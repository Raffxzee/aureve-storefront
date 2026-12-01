import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import process from 'node:process'
import Database from 'better-sqlite3'

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const firstCheckoutKey = '00000000-0000-4000-8000-000000000001'
const midtransTestSignatureSecret = 'readiness-only-test-fixture'
let testDirectory
let serverProcess
let apiUrl
let serverOutput = ''
let sharedAdminCookie
let sharedCustomerCookie

async function getAvailablePort() {
  const listener = createServer()
  await new Promise((resolveListen, reject) => {
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', resolveListen)
  })
  const { port } = listener.address()
  await new Promise((resolveClose, reject) => listener.close((error) => error ? reject(error) : resolveClose()))
  return port
}

async function waitForApi() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (serverProcess.exitCode !== null) throw new Error(`API exited during startup:\n${serverOutput}`)
    try {
      const response = await fetch(`${apiUrl}/api/health`)
      if (response.ok) return
    } catch {
      await delay(50)
    }
  }
  throw new Error(`API did not start in time:\n${serverOutput}`)
}

async function waitForOutput(pattern) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const match = serverOutput.match(pattern)
    if (match) return match
    await delay(25)
  }
  throw new Error(`Expected email link was not logged:\n${serverOutput}`)
}

async function request(path, options = {}) {
  const response = await fetch(`${apiUrl}${path}`, options)
  return { response, body: await response.json() }
}

function signMidtransNotification(notification) {
  const signatureKey = createHash('sha512')
    .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${midtransTestSignatureSecret}`)
    .digest('hex')
  return { ...notification, signature_key: signatureKey }
}

before(async () => {
  testDirectory = await mkdtemp(resolve(tmpdir(), 'aureve-readiness-'))
  const port = await getAvailablePort()
  apiUrl = `http://127.0.0.1:${port}`
  serverProcess = spawn(process.execPath, ['server/index.js'], {
    cwd: projectDirectory,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      SEED_DEV_ADMIN: 'true',
      MIDTRANS_SERVER_KEY: '',
      MIDTRANS_SIGNATURE_SECRET_KEY: midtransTestSignatureSecret,
      MIDTRANS_IS_PRODUCTION: 'false',
      DATABASE_PATH: resolve(testDirectory, 'app.sqlite'),
      API_PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  serverProcess.stdout.setEncoding('utf8').on('data', (chunk) => { serverOutput += chunk })
  serverProcess.stderr.setEncoding('utf8').on('data', (chunk) => { serverOutput += chunk })
  await waitForApi()
})

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill('SIGTERM')
    await Promise.race([
      new Promise((resolveExit) => serverProcess.once('exit', resolveExit)),
      delay(3000),
    ])
  }
  if (testDirectory) await rm(testDirectory, { recursive: true, force: true })
})

test('email verification, password reset, admin audit log, and database backup work', async () => {
  const email = 'readiness-check@example.com'
  const initialPassword = 'first-password-123'
  const register = await request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Readiness Check', email, password: initialPassword }),
  })
  assert.equal(register.response.status, 201)
  assert.match(register.body.message, /verify/i)

  const unverifiedLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: initialPassword }),
  })
  assert.equal(unverifiedLogin.response.status, 403)
  const verificationToken = (await waitForOutput(/http:\/\/localhost:5173\/\?verifyEmail=([a-f0-9]{64})/))[1]
  const verification = await request('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: verificationToken }),
  })
  assert.equal(verification.response.status, 200)

  const verifiedLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: initialPassword }),
  })
  assert.equal(verifiedLogin.response.status, 200)
  const oldSessionCookie = verifiedLogin.response.headers.get('set-cookie').split(';')[0]
  sharedCustomerCookie = oldSessionCookie

  const forgotPassword = await request('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  assert.equal(forgotPassword.response.status, 200)
  const resetToken = (await waitForOutput(/http:\/\/localhost:5173\/\?resetPassword=([a-f0-9]{64})/))[1]
  const nextPassword = 'second-password-456'
  const resetPassword = await request('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: resetToken, password: nextPassword }),
  })
  assert.equal(resetPassword.response.status, 200)

  const oldSession = await request('/api/orders', { headers: { Cookie: oldSessionCookie } })
  assert.equal(oldSession.response.status, 401)
  const oldPasswordLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: initialPassword }),
  })
  assert.equal(oldPasswordLogin.response.status, 401)

  const adminLogin = await request('/api/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@aureve.local', password: 'AureveDemo2026!' }),
  })
  assert.equal(adminLogin.response.status, 200)
  const adminCookie = adminLogin.response.headers.get('set-cookie').split(';')[0]
  sharedAdminCookie = adminCookie
  const blockedOrigin = await request('/api/admin/settings/contact', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie, Origin: 'https://attacker.example' },
    body: JSON.stringify({
      email: 'support@example.com',
      whatsapp: '+62 812 3456 7890',
      instagram: 'https://www.instagram.com/aureve/',
      phone: '+62 812 3456 7890',
    }),
  })
  assert.equal(blockedOrigin.response.status, 403)
  const contactUpdate = await request('/api/admin/settings/contact', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      email: 'support@example.com',
      whatsapp: '+62 812 3456 7890',
      instagram: 'https://www.instagram.com/aureve/',
      phone: '+62 812 3456 7890',
    }),
  })
  assert.equal(contactUpdate.response.status, 200)
  const audit = await request('/api/admin/audit-logs', { headers: { Cookie: adminCookie } })
  assert.equal(audit.response.status, 200)
  assert.equal(audit.body.logs[0].action, 'updated')
  assert.equal(audit.body.logs[0].entityType, 'site_settings')

  const initialInventory = await request('/api/admin/products', { headers: { Cookie: adminCookie } })
  const blazer = initialInventory.body.products.find((product) => product.id === 1)
  assert.equal(blazer.stockBySize.S, 0)
  const setInventory = await request('/api/admin/products/1/inventory', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ stockBySize: { XS: 0, S: 2, M: 0, L: 0 }, expectedStockBySize: { XS: 0, S: 0, M: 0, L: 0 } }),
  })
  assert.equal(setInventory.response.status, 200)
  assert.equal(setInventory.body.product.stockBySize.S, 2)

  const checkoutBody = {
    items: [{ id: 1, size: 'S', quantity: 2 }],
    subtotal: 1,
    shipping: 1,
    total: 1,
    address: {
      name: 'Readiness Check',
      email,
      phone: '+62 812 3456 7890',
      address: '1 Example Street',
      district: 'Menteng',
      city: 'Jakarta',
      province: 'DKI Jakarta',
      postalCode: '12345',
      country: 'Indonesia',
    },
    shippingMethod: 'standard',
    paymentMethod: 'sandbox',
  }
  const unavailableMidtrans = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000005' },
    body: JSON.stringify({ ...checkoutBody, paymentMethod: 'midtrans' }),
  })
  assert.equal(unavailableMidtrans.response.status, 503)
  const missingIdempotencyKey = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(checkoutBody),
  })
  assert.equal(missingIdempotencyKey.response.status, 400)
  const invalidPostalCode = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000004' },
    body: JSON.stringify({ ...checkoutBody, address: { ...checkoutBody.address, postalCode: '1234' } }),
  })
  assert.equal(invalidPostalCode.response.status, 400)
  const checkout = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': firstCheckoutKey },
    body: JSON.stringify(checkoutBody),
  })
  assert.equal(checkout.response.status, 201)
  assert.equal(checkout.body.order.subtotal, 13440000)
  assert.equal(checkout.body.order.shipping, 0)
  assert.equal(checkout.body.order.total, 13440000)
  const checkoutRetry = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': firstCheckoutKey },
    body: JSON.stringify(checkoutBody),
  })
  assert.equal(checkoutRetry.response.status, 201)
  assert.equal(checkoutRetry.body.order.orderNumber, checkout.body.order.orderNumber)
  assert.equal(checkoutRetry.body.remainingStock[0].quantity, 0)
  const reusedCheckoutKey = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': firstCheckoutKey },
    body: JSON.stringify({ ...checkoutBody, address: { ...checkoutBody.address, city: 'Bandung' } }),
  })
  assert.equal(reusedCheckoutKey.response.status, 409)
  const oversell = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000002' },
    body: JSON.stringify({ ...checkoutBody, items: [{ id: 1, size: 'S', quantity: 1 }] }),
  })
  assert.equal(oversell.response.status, 409)
  const adminOrders = await request('/api/admin/orders', { headers: { Cookie: adminCookie } })
  const createdOrder = adminOrders.body.orders.find((order) => order.orderNumber === checkout.body.order.orderNumber)
  const cancelOrder = await request(`/api/admin/orders/${createdOrder.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ fulfillmentStatus: 'cancelled' }),
  })
  assert.equal(cancelOrder.response.status, 200)
  const restoredInventory = await request('/api/admin/products', { headers: { Cookie: adminCookie } })
  assert.equal(restoredInventory.body.products.find((product) => product.id === 1).stockBySize.S, 2)
  const invalidTransition = await request(`/api/admin/orders/${createdOrder.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ fulfillmentStatus: 'processing' }),
  })
  assert.equal(invalidTransition.response.status, 400)

  const customerLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: nextPassword }),
  })
  assert.equal(customerLogin.response.status, 200)
  const customerCookie = customerLogin.response.headers.get('set-cookie').split(';')[0]
  const shipmentCheckout = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: customerCookie, 'Idempotency-Key': '00000000-0000-4000-8000-000000000003' },
    body: JSON.stringify({ ...checkoutBody, items: [{ id: 1, size: 'S', quantity: 1 }] }),
  })
  assert.equal(shipmentCheckout.response.status, 201)
  const shipmentAdminOrders = await request('/api/admin/orders', { headers: { Cookie: adminCookie } })
  const shipmentOrder = shipmentAdminOrders.body.orders.find((order) => order.orderNumber === shipmentCheckout.body.order.orderNumber)
  const markPacked = await request(`/api/admin/orders/${shipmentOrder.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ fulfillmentStatus: 'packed' }),
  })
  assert.equal(markPacked.response.status, 200)
  const missingTracking = await request(`/api/admin/orders/${shipmentOrder.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ fulfillmentStatus: 'shipped' }),
  })
  assert.equal(missingTracking.response.status, 400)
  const unsafeTracking = await request(`/api/admin/orders/${shipmentOrder.id}/shipment`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ carrier: 'Example courier', trackingNumber: 'TRACK-123', trackingUrl: 'javascript:alert(1)' }),
  })
  assert.equal(unsafeTracking.response.status, 400)
  const saveTracking = await request(`/api/admin/orders/${shipmentOrder.id}/shipment`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ carrier: 'Example courier', trackingNumber: 'TRACK-123', trackingUrl: 'https://tracking.example/track/TRACK-123' }),
  })
  assert.equal(saveTracking.response.status, 200)
  const markShipped = await request(`/api/admin/orders/${shipmentOrder.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ fulfillmentStatus: 'shipped' }),
  })
  assert.equal(markShipped.response.status, 200)
  const markDelivered = await request(`/api/admin/orders/${shipmentOrder.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ fulfillmentStatus: 'delivered' }),
  })
  assert.equal(markDelivered.response.status, 200)
  const customerOrders = await request('/api/orders', { headers: { Cookie: customerCookie } })
  const trackedOrder = customerOrders.body.orders.find((order) => order.orderNumber === shipmentCheckout.body.order.orderNumber)
  assert.equal(trackedOrder.trackingNumber, 'TRACK-123')
  assert.equal(trackedOrder.trackingUrl, 'https://tracking.example/track/TRACK-123')
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const failedLogin = await request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'incorrect-password' }),
    })
    assert.equal(failedLogin.response.status, 401)
  }
  const limitedLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'incorrect-password' }),
  })
  assert.equal(limitedLogin.response.status, 429)

  const backupSource = resolve(testDirectory, 'backup-source.sqlite')
  const sampleDatabase = new Database(backupSource)
  sampleDatabase.exec("CREATE TABLE backup_probe (value TEXT NOT NULL); INSERT INTO backup_probe VALUES ('intact');")
  sampleDatabase.close()
  const backupDirectory = resolve(testDirectory, 'backups')
  const backupProcess = spawnSync(process.execPath, ['scripts/backup-database.js'], {
    cwd: projectDirectory,
    env: { ...process.env, DATABASE_PATH: backupSource, BACKUP_DIRECTORY: backupDirectory },
    encoding: 'utf8',
  })
  assert.equal(backupProcess.status, 0, backupProcess.stderr || backupProcess.stdout)
  const backupFiles = await readdir(backupDirectory)
  assert.equal(backupFiles.length, 1)
  const checkedBackup = new Database(resolve(backupDirectory, backupFiles[0]), { readonly: true })
  assert.equal(checkedBackup.prepare('SELECT value FROM backup_probe').get().value, 'intact')
  checkedBackup.close()
})

test('Midtrans webhook verifies notifications and applies stock changes once', async () => {
  const database = new Database(resolve(testDirectory, 'app.sqlite'))
  const stockBefore = database.prepare(`
    SELECT quantity FROM product_inventory WHERE product_id = 1 AND size = 'S'
  `).get().quantity
  const paymentTotal = 6960000
  database.transaction(() => {
    database.prepare(`
      UPDATE product_inventory SET quantity = ? WHERE product_id = 1 AND size = 'S'
    `).run(stockBefore + 2)
    const insertOrder = database.prepare(`
      INSERT INTO orders (
        order_number, user_id, subtotal, shipping, total, shipping_method, shipping_address,
        payment_method, payment_status, midtrans_order_id, midtrans_gross_amount,
        reservation_expires_at, customer_email, currency_code
      ) VALUES (?, NULL, ?, ?, ?, 'standard', ?, 'midtrans', 'pending', ?, ?, ?, ?, 'IDR')
    `)
    const insertItem = database.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, size, quantity)
      VALUES ((SELECT id FROM orders WHERE order_number = ?), 1, 'Sculpted Wool Blazer', 6720000, 'S', 1)
    `)
    const reserveStock = database.prepare(`
      UPDATE product_inventory SET quantity = quantity - 1 WHERE product_id = 1 AND size = 'S'
    `)
    for (const orderId of ['AUR-MIDTRANS-PAID', 'AUR-MIDTRANS-FAILED']) {
      insertOrder.run(
        orderId,
        6720000,
        240000,
        paymentTotal,
        JSON.stringify({ name: 'Webhook Test', email: 'webhook@example.com' }),
        orderId,
        paymentTotal,
        Date.now() + 45 * 60 * 1000,
        'webhook@example.com',
      )
      insertItem.run(orderId)
      reserveStock.run()
    }
  })()
  database.close()

  const paidNotification = {
    order_id: 'AUR-MIDTRANS-PAID',
    status_code: '200',
    gross_amount: `${paymentTotal}.00`,
    transaction_status: 'settlement',
  }
  const invalidSignature = await request('/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...signMidtransNotification(paidNotification), signature_key: '0'.repeat(128) }),
  })
  assert.equal(invalidSignature.response.status, 403)

  const amountMismatchNotification = signMidtransNotification({
    ...paidNotification,
    gross_amount: `${paymentTotal + 1}.00`,
  })
  const amountMismatch = await request('/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(amountMismatchNotification),
  })
  assert.equal(amountMismatch.response.status, 400)

  const signedPaidNotification = signMidtransNotification(paidNotification)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const paidWebhook = await request('/api/payments/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(signedPaidNotification),
    })
    assert.equal(paidWebhook.response.status, 200)
  }

  const failedNotification = signMidtransNotification({
    order_id: 'AUR-MIDTRANS-FAILED',
    status_code: '202',
    gross_amount: `${paymentTotal}.00`,
    transaction_status: 'deny',
  })
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const failedWebhook = await request('/api/payments/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(failedNotification),
    })
    assert.equal(failedWebhook.response.status, 200)
  }

  const checkedDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const paymentOrders = checkedDatabase.prepare(`
    SELECT order_number AS orderNumber, payment_status AS paymentStatus, fulfillment_status AS fulfillmentStatus
    FROM orders WHERE midtrans_order_id LIKE 'AUR-MIDTRANS-%'
  `).all()
  const paidOrder = paymentOrders.find((order) => order.orderNumber === 'AUR-MIDTRANS-PAID')
  const failedOrder = paymentOrders.find((order) => order.orderNumber === 'AUR-MIDTRANS-FAILED')
  assert.equal(paidOrder.paymentStatus, 'paid')
  assert.equal(paidOrder.fulfillmentStatus, 'processing')
  assert.equal(failedOrder.paymentStatus, 'failed')
  assert.equal(failedOrder.fulfillmentStatus, 'cancelled')
  assert.equal(checkedDatabase.prepare(`
    SELECT quantity FROM product_inventory WHERE product_id = 1 AND size = 'S'
  `).get().quantity, stockBefore + 1)
  checkedDatabase.close()
})

test('expired unpaid orders are cancelled and stock is restored once', async () => {
  assert.ok(sharedAdminCookie)
  assert.ok(sharedCustomerCookie)

  const seedInventory = await request('/api/admin/products/2/inventory', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({ stockBySize: { S: 0, M: 3, L: 0, XL: 0 }, expectedStockBySize: { S: 0, M: 0, L: 0, XL: 0 } }),
  })
  assert.equal(seedInventory.response.status, 200)
  assert.equal(seedInventory.body.product.stockBySize.M, 3)

  const expiredCheckout = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000002', Cookie: sharedCustomerCookie },
    body: JSON.stringify({
      items: [{ id: 2, size: 'M', quantity: 2 }],
      address: {
        name: 'Readiness Check',
        email: 'readiness-check@example.com',
        phone: '+62 812 3456 7890',
        address: '1 Example Street',
        district: 'Menteng',
        city: 'Jakarta',
        province: 'DKI Jakarta',
        postalCode: '12345',
        country: 'Indonesia',
      },
      shippingMethod: 'standard',
      paymentMethod: 'sandbox',
    }),
  })
  assert.equal(expiredCheckout.response.status, 201)

  const expiredDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  expiredDatabase.prepare('UPDATE orders SET reservation_expires_at = ? WHERE order_number = ?')
    .run(Date.now() - 1000, expiredCheckout.body.order.orderNumber)
  expiredDatabase.close()

  const expiredSweep = await request('/api/admin/orders/expire-reservations', {
    method: 'POST',
    headers: { Cookie: sharedAdminCookie },
  })
  assert.equal(expiredSweep.response.status, 200)
  assert.equal(expiredSweep.body.cancelledCount, 1)

  const restoredInventory = await request('/api/admin/products', { headers: { Cookie: sharedAdminCookie } })
  const restoredProduct = restoredInventory.body.products.find((product) => product.id === 2)
  assert.equal(restoredProduct.stockBySize.M, 3)

  const paidDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  paidDatabase.transaction(() => {
    const orderNumber = `AUR-PAID-${Date.now()}`
    const insertOrder = paidDatabase.prepare(`
      INSERT INTO orders (
        order_number, user_id, subtotal, shipping, total, shipping_method,
        shipping_address, payment_method, payment_status, fulfillment_status,
        reservation_expires_at, currency_code
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, 'IDR')
    `)
    const subtotal = 1000000
    const shipping = 240000
    insertOrder.run(
      orderNumber,
      subtotal,
      shipping,
      subtotal + shipping,
      'standard',
      JSON.stringify({
        name: 'Readiness Check',
        email: 'readiness-check@example.com',
        phone: '+62 812 3456 7890',
        address: '1 Example Street',
        city: 'Jakarta',
        postalCode: '12345',
        country: 'Indonesia',
      }),
      'sandbox',
      'paid',
      Date.now() - 1000,
    )
    paidDatabase.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, size, quantity)
      VALUES ((SELECT id FROM orders WHERE order_number = ?), 2, 'Relaxed Leather Trench', ?, 'M', 1)
    `).run(orderNumber, subtotal)
    paidDatabase.prepare('UPDATE product_inventory SET quantity = quantity - 1, updated_at = CURRENT_TIMESTAMP WHERE product_id = 2 AND size = ?')
      .run('M')
  })()
  paidDatabase.close()

  const paidSweep = await request('/api/admin/orders/expire-reservations', {
    method: 'POST',
    headers: { Cookie: sharedAdminCookie },
  })
  assert.equal(paidSweep.response.status, 200)
  assert.equal(paidSweep.body.cancelledCount, 0)

  const finalInventory = await request('/api/admin/products', { headers: { Cookie: sharedAdminCookie } })
  const finalProduct = finalInventory.body.products.find((product) => product.id === 2)
  assert.equal(finalProduct.stockBySize.M, 2)
})

test('admin inventory edits detect concurrent modifications (optimistic concurrency)', async () => {
  assert.ok(sharedAdminCookie)

  const productId = 3
  const getProducts = await request('/api/admin/products', { headers: { Cookie: sharedAdminCookie } })
  assert.equal(getProducts.response.status, 200)
  const product = getProducts.body.products.find((p) => p.id === productId)
  assert.ok(product)
  const initialStock = { ...product.stockBySize }

  // Admin 1 reads stock
  const admin1Read = initialStock

  // Admin 2 reads stock
  const admin2Read = initialStock

  // Admin 2 edits and saves first
  const admin2Update = await request(`/api/admin/products/${productId}/inventory`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({
      stockBySize: { XS: admin2Read.XS + 5, S: admin2Read.S, M: admin2Read.M, L: admin2Read.L, XL: admin2Read.XL },
      expectedStockBySize: admin2Read,
    }),
  })
  assert.equal(admin2Update.response.status, 200)

  // Admin 1 tries to edit with stale expected values
  const admin1Update = await request(`/api/admin/products/${productId}/inventory`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({
      stockBySize: { XS: admin1Read.XS + 10, S: admin1Read.S, M: admin1Read.M, L: admin1Read.L, XL: admin1Read.XL },
      expectedStockBySize: admin1Read,
    }),
  })
  assert.equal(admin1Update.response.status, 409)
  assert.ok(admin1Update.body.error)
  assert.ok(admin1Update.body.currentStockBySize)

  // Verify the current stock is what admin 2 set it to
  const currentStock = admin1Update.body.currentStockBySize
  assert.equal(currentStock.XS, admin2Read.XS + 5)
})

test('production refuses to start without required deployment secrets before opening the database', () => {
  const databasePath = resolve(testDirectory, 'must-not-be-created.sqlite')
  const result = spawnSync(process.execPath, ['server/index.js'], {
    cwd: projectDirectory,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_PATH: databasePath,
      API_PORT: '0',
      MIDTRANS_SERVER_KEY: '',
      MIDTRANS_SIGNATURE_SECRET_KEY: '',
      MIDTRANS_IS_PRODUCTION: 'false',
      ADMIN_EMAIL: '',
      ADMIN_PASSWORD: '',
      SMTP_HOST: '',
      SMTP_PORT: '587',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      MAIL_FROM: '',
      APP_BASE_URL: '',
    },
    encoding: 'utf8',
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Production requires valid admin credentials/)
  assert.equal(existsSync(databasePath), false)
})

test('production refuses known demo and placeholder deployment values', () => {
  const databasePath = resolve(testDirectory, 'placeholder-values.sqlite')
  const result = spawnSync(process.execPath, ['server/index.js'], {
    cwd: projectDirectory,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_PATH: databasePath,
      API_PORT: '0',
      MIDTRANS_SERVER_KEY: '',
      MIDTRANS_SIGNATURE_SECRET_KEY: '',
      MIDTRANS_IS_PRODUCTION: 'false',
      ADMIN_EMAIL: 'CHANGE_ME_admin@your-domain.com',
      ADMIN_PASSWORD: 'CHANGE_ME_use-a-long-random-password',
      SMTP_HOST: 'CHANGE_ME.smtp-provider.com',
      SMTP_PORT: '587',
      SMTP_USER: 'user',
      SMTP_PASSWORD: 'password',
      MAIL_FROM: 'AUREVE <no-reply@your-domain.com>',
      APP_BASE_URL: 'https://CHANGE_ME-your-domain.com',
    },
    encoding: 'utf8',
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /demo or example values/)
  assert.equal(existsSync(databasePath), false)
})
