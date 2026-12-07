import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { createServer as createHttpServer } from 'node:http'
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
import {
  cancelBiteshipOrder,
  getFallbackShippingRates,
  getCourierCode,
  getMissingShippingConfigVariables,
  getShipmentTracking,
  getShippingRates,
  refreshShipmentTracking,
  mapBiteshipTrackingStatus,
  refreshPendingShipmentStatuses,
} from '../server/shipping.js'
import { getCustomerStatusSteps } from '../src/customerStatus.js'
import { formatTrackingEstimate, formatTrackingStatus } from '../src/trackingFormat.js'
import { createDeliveredEmailSender } from '../server/shippingNotifications.js'
import {
  getCheckoutShippingValidationErrors,
  getShippingRateErrorMessage,
} from '../src/shippingErrors.js'

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const firstCheckoutKey = '00000000-0000-4000-8000-000000000001'
const midtransTestSignatureSecret = 'readiness-only-test-fixture'
let testDirectory
let serverProcess
let shippingServer
let apiUrl
let shippingBaseUrl
let serverOutput = ''
let sharedAdminCookie
let sharedCustomerCookie
let smtpServer
let smtpRejectMessages = false
const smtpMessages = []
const smtpSockets = new Set()
const shipmentRequestCounts = new Map()
const shippingRateBodies = []
const shipmentBodies = []
const trackingRequestPaths = []
const shipmentCancellationRequests = []
const shipmentCancellationFailureIds = new Set()

test('tracking labels and delivery estimates are customer-readable', () => {
  assert.equal(formatTrackingStatus('picked_up'), 'Dijemput kurir')
  assert.equal(formatTrackingStatus('in_transit'), 'Dalam perjalanan')
  assert.equal(formatTrackingStatus('unmapped'), 'Pembaruan pengiriman')
  assert.equal(formatTrackingEstimate('3-6 days'), '3 sampai 6 hari')
  assert.equal(formatTrackingEstimate('3-6 business days'), '3 sampai 6 hari kerja')
})

test('Biteship shipment cancellation uses its documented order endpoint and reason fields', async () => {
  let requestUrl = ''
  let requestOptions
  const result = await cancelBiteshipOrder('fixture-order-id', 'Customer request', {
    config: { apiKey: 'fixture-only', baseUrl: 'https://shipping.invalid' },
    fetchImpl: async (url, options) => {
      requestUrl = url
      requestOptions = options
      return new Response(JSON.stringify({ success: true, status: 'cancelled' }))
    },
  })
  assert.equal(result.success, true)
  assert.equal(requestUrl, 'https://shipping.invalid/v1/orders/fixture-order-id/cancel')
  assert.equal(requestOptions.method, 'POST')
  assert.deepEqual(JSON.parse(requestOptions.body), {
    cancellation_reason_code: 'others',
    cancellation_reason: 'Customer request',
  })
})

test('fallback shipping rates retain fixed services and complimentary standard threshold', () => {
  const belowThreshold = getFallbackShippingRates(7999999)
  assert.deepEqual(belowThreshold.map(({ id, price }) => [id, price]), [
    ['standard', 240000],
    ['express', 400000],
  ])
  const atThreshold = getFallbackShippingRates(8000000)
  assert.deepEqual(atThreshold.map(({ id, price }) => [id, price]), [
    ['standard', 0],
    ['express', 400000],
  ])
})

test('shipping configuration and provider failures map to safe frontend messages', async () => {
  const form = {
    firstName: 'Readiness',
    lastName: 'User',
    email: 'readiness@example.com',
    phone: '+62 812 3456 7890',
    address: '',
    district: 'Menteng',
    city: 'Jakarta',
    province: 'DKI Jakarta',
    postalCode: '12345',
    country: 'Indonesia',
  }
  assert.deepEqual(getCheckoutShippingValidationErrors(form), {
    address: 'Alamat lengkap wajib diisi minimal 10 karakter.',
  })
  const missingConfig = {
    apiKey: '',
    baseUrl: '',
    originCity: '',
    originDistrict: '',
    originPostalCode: '',
    originAddress: '',
    couriers: 'jne',
  }
  assert.deepEqual(getMissingShippingConfigVariables(missingConfig, { allowMissingApiKey: false }), [
    'SHIPPING_API_KEY',
    'SHIPPING_BASE_URL',
    'SHIPPING_ORIGIN_CITY',
    'SHIPPING_ORIGIN_DISTRICT',
    'SHIPPING_ORIGIN_POSTAL_CODE',
    'SHIPPING_ORIGIN_ADDRESS',
  ])
  await assert.rejects(
    getShippingRates({
      address: { postalCode: '12345' },
      items: [{ name: 'Test item', value: 1000, quantity: 1, weightGrams: 500, lengthCm: 10, widthCm: 10, heightCm: 10 }],
      config: missingConfig,
    }),
    (error) => error.status === 503 && error.missingFields.includes('SHIPPING_API_KEY'),
  )
  await assert.rejects(
    getShippingRates({
      address: { postalCode: '12345' },
      items: [{ name: 'Test item', value: 1000, quantity: 1, weightGrams: 500, lengthCm: 10, widthCm: 10, heightCm: 10 }],
      config: {
        apiKey: 'not-a-real-test-credential',
        baseUrl: 'https://shipping.invalid',
        originCity: 'Jakarta',
        originDistrict: 'Menteng',
        originPostalCode: '12345',
        originAddress: 'Test street',
        couriers: 'jne',
      },
      fetchImpl: async () => new Response(JSON.stringify({ success: false }), { status: 503 }),
    }),
    (error) => error.status === 502 && error.message === 'Penyedia pengiriman gagal memuat tarif.',
  )
  const providerFailure = { status: 502, message: 'Penyedia pengiriman gagal memuat tarif.' }
  assert.equal(getShippingRateErrorMessage({ status: 503 }), 'Pengiriman belum dikonfigurasi. Hubungi admin.')
  assert.equal(
    getShippingRateErrorMessage({ status: 400, data: { missingFields: ['address', 'contactEmail'] } }),
    'Lengkapi: Alamat lengkap, Email.',
  )
  assert.equal(getShippingRateErrorMessage(providerFailure), 'Penyedia pengiriman gagal memuat tarif.')
  assert.notEqual(getShippingRateErrorMessage(providerFailure), 'Complete all contact and delivery details.')
  assert.equal(getShippingRateErrorMessage(new TypeError('Network error')), 'Tarif tidak bisa dimuat. Coba lagi.')
})

test('Biteship tracking responses map to internal delivery statuses', async () => {
  const statuses = [
    ['picked', 'picked_up'],
    ['inTransit', 'in_transit'],
    ['droppingOff', 'in_transit'],
    ['delivered', 'delivered'],
    ['returned', 'returned'],
    ['cancelled', 'cancelled'],
    ['not-yet-mapped', 'unknown'],
  ]
  for (const [providerStatus, internalStatus] of statuses) {
    assert.equal(mapBiteshipTrackingStatus(providerStatus), internalStatus)
  }
  assert.equal(mapBiteshipTrackingStatus(null), 'unknown')

  let requestUrl = ''
  let requestMethod = ''
  const tracking = await getShipmentTracking('WB-123', 'jne', {
    config: { apiKey: 'fixture-only', baseUrl: 'https://shipping.invalid' },
    fetchImpl: async (url, options) => {
      requestUrl = url
      requestMethod = options.method
      return new Response(JSON.stringify({
        status: 'inTransit',
        history: [{ status: 'picked', note: 'Paket dijemput kurir', updated_at: '2026-03-01T10:00:00.000Z' }],
      }))
    },
  })
  assert.equal(requestUrl, 'https://shipping.invalid/v1/trackings/WB-123/couriers/jne')
  assert.equal(requestMethod, 'GET')
  assert.equal(tracking.status, 'inTransit')
  assert.deepEqual(tracking.history, [{
    occurredAt: '2026-03-01T10:00:00.000Z',
    status: 'picked_up',
    note: 'Paket dijemput kurir',
  }])
  assert.equal(getCourierCode('jne:reg'), 'jne')
  assert.equal(getCourierCode('SiCepat'), 'sicepat')
})

test('shipment tracking checks skip completed orders and isolate provider failures', async () => {
  const database = new Database(':memory:')
  database.exec(`
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      order_number TEXT NOT NULL,
      tracking_number TEXT,
      courier_code TEXT,
      shipping_rate_id TEXT,
      shipping_carrier TEXT,
      shipping_status TEXT,
      shipping_status_updated_at TEXT,
      shipping_last_checked_at TEXT,
      shipping_error TEXT
    );
    CREATE TABLE shipment_tracking_events (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      occurred_at TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL,
      event_key TEXT NOT NULL UNIQUE
    );
    INSERT INTO orders VALUES
      (1, 'ERR', 'ERR-WAYBILL', 'jne', 'jne:reg', 'JNE', NULL, NULL, NULL, NULL),
      (2, 'DELIVERED', 'DELIVERED-WAYBILL', 'jne', 'jne:reg', 'JNE', NULL, NULL, NULL, NULL),
      (3, 'UNKNOWN', 'UNKNOWN-WAYBILL', 'jne', 'jne:reg', 'JNE', 'in_transit', '2025-01-01T00:00:00.000Z', NULL, NULL),
      (4, 'DONE', 'DONE-WAYBILL', 'jne', 'jne:reg', 'JNE', 'delivered', '2025-01-01T00:00:00.000Z', NULL, NULL),
      (5, 'RETURNED', 'RETURNED-WAYBILL', 'jne', 'jne:reg', 'JNE', 'returned', '2025-01-01T00:00:00.000Z', NULL, NULL),
      (6, 'CANCELLED', 'CANCELLED-WAYBILL', 'jne', 'jne:reg', 'JNE', 'cancelled', '2025-01-01T00:00:00.000Z', NULL, NULL),
      (7, 'NO_TRACKING_CODE', 'NO-CODE-WAYBILL', NULL, NULL, NULL, NULL, NULL, NULL, NULL);
  `)
  const requestedTrackingPaths = []
  const reportedErrors = []
  const statusChanges = []
  const deliveredNotifications = []
  const now = Date.parse('2026-03-01T12:00:00.000Z')
  const fetchImpl = async (url) => {
    requestedTrackingPaths.push(new URL(url).pathname)
    if (url.includes('ERR-WAYBILL')) return new Response('{}', { status: 503 })
    const status = url.includes('DELIVERED-WAYBILL') ? 'delivered' : 'unmapped-state'
    return new Response(JSON.stringify({
      status,
      history: [{ status, note: 'Paket diperbarui', updated_at: new Date(now).toISOString() }],
    }))
  }
  const firstRun = await refreshPendingShipmentStatuses(database, {
    config: { apiKey: 'fixture-only', baseUrl: 'https://shipping.invalid' },
    now,
    intervalMinutes: 30,
    fetchImpl,
    onStatusChange: (order, previousStatus, status) => statusChanges.push([order.id, previousStatus, status]),
    onDelivered: (order) => deliveredNotifications.push(order.id),
    onError: (order) => reportedErrors.push(order.id),
  })
  assert.deepEqual(firstRun, { checked: 3, updated: 1 })
  assert.deepEqual(requestedTrackingPaths, [
    '/v1/trackings/ERR-WAYBILL/couriers/jne',
    '/v1/trackings/DELIVERED-WAYBILL/couriers/jne',
    '/v1/trackings/UNKNOWN-WAYBILL/couriers/jne',
  ])
  assert.deepEqual(reportedErrors, [1])
  assert.deepEqual(statusChanges, [[2, null, 'delivered']])
  assert.deepEqual(deliveredNotifications, [2])
  const trackedOrders = database.prepare(`
    SELECT id, shipping_status AS status,
      shipping_status_updated_at AS statusUpdatedAt,
      shipping_last_checked_at AS lastCheckedAt
    FROM orders ORDER BY id
  `).all()
  assert.equal(trackedOrders[1].status, 'delivered')
  assert.equal(trackedOrders[1].statusUpdatedAt, new Date(now).toISOString())
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM shipment_tracking_events').get().count, 2)
  assert.equal(trackedOrders[2].status, 'in_transit')
  assert.equal(trackedOrders[2].statusUpdatedAt, '2025-01-01T00:00:00.000Z')
  assert.equal(trackedOrders[2].lastCheckedAt, new Date(now).toISOString())
  const secondRun = await refreshPendingShipmentStatuses(database, {
    config: { apiKey: 'fixture-only', baseUrl: 'https://shipping.invalid' },
    now: now + 5 * 60 * 1000,
    intervalMinutes: 30,
    fetchImpl,
    onStatusChange: (order, previousStatus, status) => statusChanges.push([order.id, previousStatus, status]),
    onDelivered: (order) => deliveredNotifications.push(order.id),
    onError: (order) => reportedErrors.push(order.id),
  })
  assert.deepEqual(secondRun, { checked: 0, updated: 0 })
  assert.deepEqual(deliveredNotifications, [2])
  assert.deepEqual(statusChanges, [[2, null, 'delivered']])
  database.close()
})

test('tracking event inserts are idempotent and invalid provider data preserves saved history', async () => {
  const database = new Database(':memory:')
  database.exec(`
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      tracking_number TEXT,
      courier_code TEXT,
      shipping_rate_id TEXT,
      shipping_carrier TEXT,
      shipping_status TEXT,
      shipping_status_updated_at TEXT,
      shipping_last_checked_at TEXT,
      shipping_error TEXT
    );
    INSERT INTO orders VALUES (1, 'WB-1', 'jne', 'jne:reg', 'JNE', 'in_transit', '2026-03-01T10:00:00.000Z', NULL, NULL);
    CREATE TABLE shipment_tracking_events (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      occurred_at TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL,
      event_key TEXT NOT NULL UNIQUE
    );
    INSERT INTO shipment_tracking_events VALUES
      (1, 1, '2026-03-01T10:00:00.000Z', 'in_transit', 'Paket bergerak', 'existing-event');
  `)
  const order = { id: 1, waybill: 'WB-1', courierCode: 'jne', shippingStatus: 'in_transit' }
  const options = {
    config: { apiKey: 'fixture-only', baseUrl: 'https://shipping.invalid' },
    fetchImpl: async () => new Response(JSON.stringify({
      status: 'inTransit',
      history: [{ status: 'in_transit', note: 'Paket bergerak', updated_at: '2026-03-01T10:00:00.000Z' }],
    })),
  }
  const first = await refreshShipmentTracking(database, order, options)
  const second = await refreshShipmentTracking(database, order, options)
  assert.equal(first.inserted, 1)
  assert.equal(second.inserted, 0)
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM shipment_tracking_events').get().count, 2)

  const invalid = await refreshShipmentTracking(database, order, {
    ...options,
    fetchImpl: async () => new Response(JSON.stringify({ status: 'delivered', history: 'invalid' })),
  })
  assert.equal(invalid.success, false)
  assert.equal(database.prepare('SELECT shipping_status FROM orders WHERE id = 1').get().shipping_status, 'in_transit')
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM shipment_tracking_events').get().count, 2)

  const timedOut = await refreshShipmentTracking(database, order, {
    ...options,
    fetchImpl: async () => { throw new DOMException('timeout', 'TimeoutError') },
  })
  assert.equal(timedOut.success, false)
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM shipment_tracking_events').get().count, 2)
  database.close()
})

test('delivered notification email is sent only once', async () => {
  const database = new Database(':memory:')
  database.exec(`
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      order_number TEXT NOT NULL,
      customer_email TEXT,
      shipping_status TEXT,
      delivered_email_sent_at TEXT
    );
    INSERT INTO orders VALUES (1, 'AUR-DELIVERED', 'customer@example.test', 'delivered', NULL);
  `)
  const emails = []
  const auditEvents = []
  const sendDeliveredEmail = createDeliveredEmailSender({
    database,
    sendEmail: async (email) => {
      emails.push(email)
      return true
    },
    recordAudit: (...event) => auditEvents.push(event),
  })
  assert.equal(await sendDeliveredEmail(1), true)
  assert.equal(await sendDeliveredEmail(1), false)
  assert.equal(emails.length, 1)
  assert.equal(emails[0].subject, 'Pesanan AUREVÉ AUR-DELIVERED sudah sampai')
  assert.ok(database.prepare('SELECT delivered_email_sent_at FROM orders WHERE id = 1').get().delivered_email_sent_at)
  assert.equal(auditEvents.filter(([, action]) => action === 'delivery_email_sent').length, 1)
  database.close()
})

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
  const deadline = Date.now() + 15000
  let lastHealthCheckError
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) throw new Error(`API exited during startup:\n${serverOutput}`)
    try {
      const response = await fetch(`${apiUrl}/api/health`, {
        signal: AbortSignal.timeout(2000),
      })
      if (response.ok) return
    } catch (error) {
      lastHealthCheckError = error
    }
    if (serverProcess.exitCode !== null) throw new Error(`API exited during startup:\n${serverOutput}`)
    await delay(Math.min(50, Math.max(0, deadline - Date.now())))
  }
  throw new Error(`API did not start in time:\n${serverOutput}${lastHealthCheckError ? `Health check: ${lastHealthCheckError.message}` : ''}`)
}

async function stopServer() {
  if (!serverProcess) return

  const child = serverProcess
  if (child.exitCode === null && child.signalCode === null) {
    let resolveExit
    const exited = new Promise((resolvePromise) => {
      resolveExit = resolvePromise
      child.once('exit', resolvePromise)
    })
    child.kill('SIGTERM')
    const gracefulExit = await Promise.race([
      exited.then(() => true),
      delay(3000).then(() => false),
    ])
    if (!gracefulExit && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await exited
    }
    child.removeListener('exit', resolveExit)
  }
  child.stdout?.destroy()
  child.stderr?.destroy()
}

async function closeTestServers() {
  if (shippingServer?.listening) {
    shippingServer.closeAllConnections?.()
    await new Promise((resolveClose, rejectClose) => {
      shippingServer.close((error) => error ? rejectClose(error) : resolveClose())
    })
  }
  if (smtpServer?.listening) {
    for (const socket of smtpSockets) socket.destroy()
    await new Promise((resolveClose, rejectClose) => {
      smtpServer.close((error) => error ? rejectClose(error) : resolveClose())
    })
  }
}

async function cleanupTestResources() {
  await stopServer()
  await closeTestServers()
  if (testDirectory) await rm(testDirectory, { recursive: true, force: true })
}

process.once('exit', () => {
  if (serverProcess && serverProcess.exitCode === null && serverProcess.signalCode === null) {
    serverProcess.kill('SIGKILL')
  }
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    const exitCode = signal === 'SIGINT' ? 130 : 143
    cleanupTestResources().then(
      () => process.exit(exitCode),
      (error) => {
        console.error('Test cleanup failed:', error)
        process.exit(exitCode)
      },
    )
  })
}

async function waitForEmail(predicate) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const email = smtpMessages.find(predicate)
    if (email) return email
    await delay(25)
  }
  throw new Error('Expected email was not captured by the local SMTP test server.')
}

async function request(path, options = {}) {
  let response
  try {
    response = await fetch(`${apiUrl}${path}`, { ...options, signal: AbortSignal.timeout(30000) })
  } catch (error) {
    throw new Error(`Request ${path} failed: ${error.message}`, { cause: error })
  }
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
  smtpServer = createServer((socket) => {
    smtpSockets.add(socket)
    socket.once('close', () => smtpSockets.delete(socket))
    socket.setEncoding('utf8')
    let buffer = ''
    let collectingMessage = false
    let message = ''
    socket.write('220 readiness.test ESMTP\r\n')
    socket.on('data', (chunk) => {
      buffer += chunk
      while (buffer.length > 0) {
        if (collectingMessage) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end < 0) {
            const retainedLength = Math.min(buffer.length, 4)
            message += buffer.slice(0, buffer.length - retainedLength)
            buffer = buffer.slice(buffer.length - retainedLength)
            return
          }
          message += buffer.slice(0, end)
          buffer = buffer.slice(end + 5)
          collectingMessage = false
          smtpMessages.push(message)
          socket.write('250 Message accepted\r\n')
          continue
        }
        const lineEnd = buffer.indexOf('\r\n')
        if (lineEnd < 0) return
        const line = buffer.slice(0, lineEnd)
        buffer = buffer.slice(lineEnd + 2)
        if (/^(EHLO|HELO) /i.test(line)) socket.write('250-readiness.test\r\n250 SIZE 1000000\r\n')
        else if (/^RCPT TO:/i.test(line) && smtpRejectMessages) socket.write('550 Recipient rejected for test\r\n')
        else if (/^DATA$/i.test(line)) {
          collectingMessage = true
          message = ''
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
        } else if (/^QUIT$/i.test(line)) {
          socket.write('221 Bye\r\n')
          socket.end()
        } else {
          socket.write('250 OK\r\n')
        }
      }
    })
  })
  await new Promise((resolveListen, reject) => {
    smtpServer.once('error', reject)
    smtpServer.listen(0, '127.0.0.1', resolveListen)
  })
  shippingServer = createHttpServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
      response.setHeader('Content-Type', 'application/json')
      if (request.url === '/v1/rates/couriers') {
        shippingRateBodies.push(body)
        response.end(JSON.stringify({
          success: true,
          pricing: [{
            courier_code: 'jne',
            courier_service_code: 'reg',
            price: 240000,
            courier_name: 'JNE',
            courier_service_name: 'Regular',
            duration: '2-3 days',
          }],
        }))
        return
      }
      const cancellationMatch = request.url.match(/^\/v1\/orders\/([^/]+)\/cancel$/)
      if (cancellationMatch) {
        const orderId = decodeURIComponent(cancellationMatch[1])
        shipmentCancellationRequests.push({ orderId, body })
        if (shipmentCancellationFailureIds.has(orderId)) {
          response.statusCode = 502
          response.end(JSON.stringify({ success: false, status: 'pending' }))
          return
        }
        response.end(JSON.stringify({ success: true, status: 'cancelled' }))
        return
      }
      if (request.url === '/v1/orders') {
        shipmentBodies.push(body)
        const referenceId = body.reference_id
        shipmentRequestCounts.set(referenceId, (shipmentRequestCounts.get(referenceId) || 0) + 1)
        if (referenceId.includes('SHIP-FAIL')) {
          response.statusCode = 502
          response.end(JSON.stringify({ success: false }))
          return
        }
        response.end(JSON.stringify({
          success: true,
          courier: {
            company: 'JNE',
            waybill_id: `WAYBILL-${referenceId}`,
            tracking_id: `TRACKING-${referenceId}`,
            link: 'https://track.biteship.com/',
          },
        }))
        return
      }
      if (/^\/v1\/trackings\/[^/]+\/couriers\/[^/]+$/.test(request.url)) {
        trackingRequestPaths.push(request.url)
        response.end(JSON.stringify({
          status: 'inTransit',
          courier: { company: 'JNE', driver_phone: '+628111222333' },
          destination: {
            contact_name: 'Receiver Private Name',
            contact_phone: '+628111222333',
            address: '99 Secret Road',
          },
          history: [{
            status: 'inTransit',
            note: 'Paket bergerak menuju tujuan',
            updated_at: '2026-12-04T02:00:00.000Z',
            contact_name: 'Receiver Private Name',
            contact_phone: '+628111222333',
            address: '99 Secret Road',
          }],
        }))
        return
      }
      response.statusCode = 404
      response.end(JSON.stringify({ success: false }))
    })
  })
  await new Promise((resolveListen, reject) => {
    shippingServer.once('error', reject)
    shippingServer.listen(0, '127.0.0.1', resolveListen)
  })
  shippingBaseUrl = `http://127.0.0.1:${shippingServer.address().port}`
  const port = await getAvailablePort()
  apiUrl = `http://127.0.0.1:${port}`
  serverProcess = spawn(process.execPath, ['server/index.js'], {
    cwd: projectDirectory,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      SEED_DEV_ADMIN: 'true',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtpServer.address().port),
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      MAIL_FROM: 'AUREVE Readiness <readiness@example.test>',
      MIDTRANS_SERVER_KEY: '',
      MIDTRANS_SIGNATURE_SECRET_KEY: midtransTestSignatureSecret,
      MIDTRANS_IS_PRODUCTION: 'false',
      SHIPPING_PROVIDER: 'biteship',
      SHIPPING_API_KEY: 'readiness-only-biteship-fixture',
      SHIPPING_BASE_URL: shippingBaseUrl,
      SHIPPING_ORIGIN_CONTACT_NAME: 'Readiness Warehouse',
      SHIPPING_ORIGIN_CONTACT_PHONE: '+62 812 3456 7890',
      SHIPPING_ORIGIN_ADDRESS: '1 Warehouse Street',
      SHIPPING_ORIGIN_CITY: 'Jakarta',
      SHIPPING_ORIGIN_DISTRICT: 'Menteng',
      SHIPPING_ORIGIN_POSTAL_CODE: '54321',
      SHIPPING_TRACKING_CACHE_MINUTES: '10',
      DATABASE_PATH: resolve(testDirectory, 'app.sqlite'),
      API_PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  try {
    serverProcess.stdout.setEncoding('utf8').on('data', (chunk) => { serverOutput += chunk })
    serverProcess.stderr.setEncoding('utf8').on('data', (chunk) => { serverOutput += chunk })
    await waitForApi()
    const database = new Database(resolve(testDirectory, 'app.sqlite'))
    database.prepare(`
      UPDATE products SET weight_grams = 1000, length_cm = 30, width_cm = 20, height_cm = 10,
        description = CASE WHEN description = '' THEN 'A readiness test product description.' ELSE description END
    `).run()
    database.close()
  } catch (error) {
    try {
      await cleanupTestResources()
    } catch (cleanupError) {
      console.error('Test setup cleanup failed:', cleanupError)
    }
    throw error
  }
}, { timeout: 30000 })

after(async () => {
  await cleanupTestResources()
}, { timeout: 15000 })

test('unknown API paths return a JSON 404 response', async () => {
  for (const path of ['/api/', '/api/unknown']) {
    const result = await request(path)
    assert.equal(result.response.status, 404)
    assert.deepEqual(result.body, { error: 'Not found.' })
  }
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
  const verificationEmail = await waitForEmail((message) => message.includes('Verify your email address'))
  assert.ok(verificationEmail.includes('Verify your email address'))
  const verificationDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const verificationToken = randomBytes(32).toString('hex')
  const setVerificationToken = verificationDatabase.prepare(`
    UPDATE email_verification_tokens SET token_hash = ?
    WHERE user_id = (SELECT id FROM users WHERE email = ?)
  `).run(createHash('sha256').update(verificationToken).digest('hex'), email)
  assert.equal(setVerificationToken.changes, 1)
  verificationDatabase.close()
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
  const resetDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const resetToken = randomBytes(32).toString('hex')
  const setResetToken = resetDatabase.prepare(`
    UPDATE password_reset_tokens SET token_hash = ?
    WHERE user_id = (SELECT id FROM users WHERE email = ?)
  `).run(createHash('sha256').update(resetToken).digest('hex'), email)
  assert.equal(setResetToken.changes, 1)
  resetDatabase.close()
  assert.ok(resetToken)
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
  const missingPackageWeight = await request('/api/admin/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      name: 'Package validation test',
      price: 1000,
      category: 'Test',
      color: 'Black',
      material: 'Cotton',
      audience: 'unisex',
      sizes: ['One Size'],
      gallery: ['https://images.example.test/package.jpg'],
      description: '',
      weightGrams: 0,
      lengthCm: 10,
      widthCm: 10,
      heightCm: 10,
    }),
  })
  assert.equal(missingPackageWeight.response.status, 201)
  assert.ok(missingPackageWeight.body.product.missingFields.includes('weight_grams'))
  assert.ok(missingPackageWeight.body.product.missingFields.includes('stock'))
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

  const auditFixtureDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const insertAuditFixture = auditFixtureDatabase.prepare(`
    INSERT INTO admin_audit_logs (actor_email, action, entity_type, entity_id, details)
    VALUES ('admin@example.test', ?, ?, ?, ?)
  `)
  const olderOrderAuditId = Number(insertAuditFixture.run(
    'status_changed',
    'order',
    'cursor-test-order',
    JSON.stringify({ orderNumber: 'AUR-CURSOR-TEST', customerName: 'Cursor Test' }),
  ).lastInsertRowid)
  const olderOtherAuditId = Number(insertAuditFixture.run(
    'cursor_fixture',
    'site_settings',
    'cursor-test-older',
    '{}',
  ).lastInsertRowid)
  const newerOrderAuditId = Number(insertAuditFixture.run(
    'status_changed',
    'order',
    'cursor-test-order',
    JSON.stringify({ orderNumber: 'AUR-CURSOR-TEST', customerName: 'Cursor Test' }),
  ).lastInsertRowid)
  const newestOtherAuditId = Number(insertAuditFixture.run(
    'cursor_fixture',
    'site_settings',
    'cursor-test-newest',
    '{}',
  ).lastInsertRowid)
  auditFixtureDatabase.close()

  const firstAuditPage = await request('/api/admin/audit-logs?limit=2', {
    headers: { Cookie: adminCookie },
  })
  assert.equal(firstAuditPage.response.status, 200)
  assert.equal(firstAuditPage.body.hasMore, true)
  assert.equal(firstAuditPage.body.nextCursor, newerOrderAuditId)
  assert.equal(firstAuditPage.body.logs.length, 3)
  assert.ok(firstAuditPage.body.logs.some((log) => log.id === newestOtherAuditId))
  assert.ok(firstAuditPage.body.logs.some((log) => log.id === olderOrderAuditId))
  assert.equal(firstAuditPage.body.supplementalTruncated, false)

  const secondAuditPage = await request(
    `/api/admin/audit-logs?limit=2&before=${firstAuditPage.body.nextCursor}`,
    { headers: { Cookie: adminCookie } },
  )
  assert.equal(secondAuditPage.response.status, 200)
  assert.equal(secondAuditPage.body.hasMore, true)
  assert.equal(secondAuditPage.body.nextCursor, olderOrderAuditId)
  assert.equal(secondAuditPage.body.logs.length, 3)
  assert.ok(secondAuditPage.body.logs.some((log) => log.id === olderOtherAuditId))
  assert.ok(secondAuditPage.body.logs.some((log) => log.id === newerOrderAuditId))
  const mergedAuditLogs = new Map(
    [...firstAuditPage.body.logs, ...secondAuditPage.body.logs].map((log) => [String(log.id), log]),
  )
  assert.equal(mergedAuditLogs.size, 4)

  for (const invalidCursor of ['0', '-1', 'not-an-integer']) {
    const invalidAuditPage = await request(`/api/admin/audit-logs?before=${invalidCursor}`, {
      headers: { Cookie: adminCookie },
    })
    assert.equal(invalidAuditPage.response.status, 400)
  }
  const invalidAuditLimit = await request('/api/admin/audit-logs?limit=101', {
    headers: { Cookie: adminCookie },
  })
  assert.equal(invalidAuditLimit.response.status, 400)

  const initialInventory = await request('/api/admin/products', { headers: { Cookie: adminCookie } })
  const blazer = initialInventory.body.products.find((product) => product.id === 1)
  assert.equal(blazer.stockBySize.S, 0)
  assert.ok(blazer.missingFields.includes('stock'))
  const unavailableBlazer = await request('/api/products')
  assert.equal(unavailableBlazer.body.products.some((product) => product.id === 1), false)
  const setInventory = await request('/api/admin/products/1/inventory', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ stockBySize: { XS: 3, S: 2, M: 0, L: 0 }, expectedStockBySize: { XS: 0, S: 0, M: 0, L: 0 } }),
  })
  assert.equal(setInventory.response.status, 200)
  assert.equal(setInventory.body.product.stockBySize.S, 2)
  const completeBlazer = await request('/api/products')
  const publicBlazer = completeBlazer.body.products.find((product) => product.id === 1)
  assert.ok(publicBlazer)
  assert.deepEqual(publicBlazer.stockBySize, { XS: 'available', S: 'low', M: 'out', L: 'out' })
  assert.ok(Object.values(publicBlazer.stockBySize).every((availability) => (
    ['available', 'low', 'out'].includes(availability)
  )))
  for (const field of [
    'unitsSold', 'units_sold', 'weightGrams', 'weight_grams', 'lengthCm', 'length_cm',
    'widthCm', 'width_cm', 'heightCm', 'height_cm',
  ]) {
    assert.equal(Object.hasOwn(publicBlazer, field), false, `Public product must omit ${field}`)
  }
  assert.equal(Object.values(publicBlazer.stockBySize).some((quantity) => typeof quantity === 'number'), false)

  const adminProductsWithStock = await request('/api/admin/products', { headers: { Cookie: adminCookie } })
  const adminBlazer = adminProductsWithStock.body.products.find((product) => product.id === 1)
  assert.equal(typeof adminBlazer.unitsSold, 'number')
  assert.equal(adminBlazer.weightGrams, 1000)
  assert.equal(adminBlazer.lengthCm, 30)
  assert.equal(adminBlazer.widthCm, 20)
  assert.equal(adminBlazer.heightCm, 10)
  assert.equal(adminBlazer.stockBySize.XS, 3)
  assert.equal(adminBlazer.stockBySize.S, 2)
  assert.equal(typeof adminBlazer.isFeatured, 'boolean')
  const sitemapResponse = await fetch(`${apiUrl}/sitemap.xml`)
  const sitemap = await sitemapResponse.text()
  assert.equal(sitemapResponse.status, 200)
  assert.match(sitemap, new RegExp(`<loc>${apiUrl}/</loc>`))
  assert.match(sitemap, new RegExp(`<loc>${apiUrl}/\\?product=1</loc>`))
  assert.doesNotMatch(sitemap, /view=(collection|journal)/)
  const robotsResponse = await fetch(`${apiUrl}/robots.txt`)
  const robots = await robotsResponse.text()
  assert.match(robots, new RegExp(`Sitemap: ${apiUrl}/sitemap\\.xml`))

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
    shippingRateId: 'jne:reg',
    shippingRatePrice: 240000,
    shippingPrice: 0,
    paymentMethod: 'sandbox',
  }
  const productForEdit = adminBlazer
  const editableProduct = Object.fromEntries([
    'name', 'price', 'category', 'color', 'material', 'audience', 'sizes', 'gallery',
    'description', 'weightGrams', 'lengthCm', 'widthCm', 'heightCm', 'isFeatured',
  ].map((field) => [field, productForEdit[field]]))
  const editIncompleteProduct = await request('/api/admin/products/1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ ...editableProduct, description: '' }),
  })
  assert.equal(editIncompleteProduct.response.status, 200)
  assert.ok(editIncompleteProduct.body.product.missingFields.includes('description'))
  const incompletePublicCatalog = await request('/api/products')
  assert.equal(incompletePublicCatalog.body.products.some((product) => product.id === 1), false)
  const publishIncompleteProduct = await request('/api/admin/products/1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ isActive: true }),
  })
  assert.equal(publishIncompleteProduct.response.status, 409)
  assert.ok(publishIncompleteProduct.body.missingFields.includes('description'))
  const incompleteCheckout = await request('/api/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': '00000000-0000-4000-8000-000000000005',
    },
    body: JSON.stringify(checkoutBody),
  })
  assert.equal(incompleteCheckout.response.status, 400)
  assert.match(incompleteCheckout.body.error, /listing is incomplete/)
  const restoreCompleteProduct = await request('/api/admin/products/1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      ...editableProduct,
      description: 'A considered wool blazer for everyday wear.',
      isFeatured: true,
    }),
  })
  assert.equal(restoreCompleteProduct.response.status, 200)
  const featuredCatalog = await request('/api/products')
  assert.equal(featuredCatalog.body.products.find((product) => product.id === 1).isFeatured, true)

  const shippingRates = await request('/api/shipping/rates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: checkoutBody.items, address: checkoutBody.address }),
  })
  assert.equal(shippingRates.response.status, 200)
  assert.ok(shippingRates.body.rates.some((rate) => rate.id === 'jne:reg' && rate.price === 0))
  const rateRequestBody = shippingRateBodies.at(-1)
  assert.equal(rateRequestBody.origin_postal_code, 54321)
  assert.equal(rateRequestBody.destination_postal_code, 12345)
  const missingStreetAddress = await request('/api/shipping/rates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: checkoutBody.items,
      address: { ...checkoutBody.address, address: '' },
    }),
  })
  assert.equal(missingStreetAddress.response.status, 400)
  assert.deepEqual(missingStreetAddress.body.missingFields, ['address'])
  assert.notEqual(missingStreetAddress.body.error, 'Complete all contact and delivery details.')
  const missingContactEmailRates = await request('/api/shipping/rates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: checkoutBody.items,
      address: { ...checkoutBody.address, email: '' },
    }),
  })
  assert.equal(missingContactEmailRates.response.status, 400)
  assert.deepEqual(missingContactEmailRates.body.missingFields, ['contactEmail'])
  const checkoutMissingStreetAddress = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000008' },
    body: JSON.stringify({ ...checkoutBody, address: { ...checkoutBody.address, address: '' } }),
  })
  assert.equal(checkoutMissingStreetAddress.response.status, 400)
  assert.deepEqual(checkoutMissingStreetAddress.body.missingFields, ['address'])
  const changedShippingRate = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000007' },
    body: JSON.stringify({ ...checkoutBody, shippingRatePrice: 239999 }),
  })
  assert.equal(changedShippingRate.response.status, 409)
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
  const missingAddressFields = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000006' },
    body: JSON.stringify({ ...checkoutBody, address: { ...checkoutBody.address, district: '', province: '' } }),
  })
  assert.equal(missingAddressFields.response.status, 400)
  assert.equal(missingAddressFields.body.error, 'Complete all contact and delivery details.')
  assert.deepEqual(missingAddressFields.body.missingFields, ['district', 'province'])
  const invalidPostalCode = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '00000000-0000-4000-8000-000000000004' },
    body: JSON.stringify({ ...checkoutBody, address: { ...checkoutBody.address, postalCode: '1234' } }),
  })
  assert.equal(invalidPostalCode.response.status, 400)
  assert.deepEqual(invalidPostalCode.body.missingFields, ['postalCode'])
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
  const cancelOrder = await request(`/api/admin/orders/${createdOrder.id}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: '{}',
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
  const anonymousFavorites = await request('/api/favorites')
  assert.equal(anonymousFavorites.response.status, 401)
  const anonymousFavoriteAdd = await request('/api/favorites/1', { method: 'POST' })
  assert.equal(anonymousFavoriteAdd.response.status, 401)
  const initialFavorites = await request('/api/favorites', { headers: { Cookie: customerCookie } })
  assert.equal(initialFavorites.response.status, 200)
  assert.deepEqual(initialFavorites.body.productIds, [])
  const missingFavoriteProduct = await request('/api/favorites/99999999', {
    method: 'POST',
    headers: { Cookie: customerCookie },
  })
  assert.equal(missingFavoriteProduct.response.status, 404)
  const addFavorite = await request('/api/favorites/1', {
    method: 'POST',
    headers: { Cookie: customerCookie },
  })
  assert.equal(addFavorite.response.status, 200)
  const addFavoriteAgain = await request('/api/favorites/1', {
    method: 'POST',
    headers: { Cookie: customerCookie },
  })
  assert.equal(addFavoriteAgain.response.status, 200)
  const savedFavorites = await request('/api/favorites', { headers: { Cookie: customerCookie } })
  assert.deepEqual(savedFavorites.body.productIds, [1])
  const deleteFavorite = await request('/api/favorites/1', {
    method: 'DELETE',
    headers: { Cookie: customerCookie },
  })
  assert.equal(deleteFavorite.response.status, 200)
  const deletedFavorites = await request('/api/favorites', { headers: { Cookie: customerCookie } })
  assert.deepEqual(deletedFavorites.body.productIds, [])
  const shipmentCheckout = await request('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: customerCookie, 'Idempotency-Key': '00000000-0000-4000-8000-000000000003' },
    body: JSON.stringify({ ...checkoutBody, items: [{ id: 1, size: 'S', quantity: 1 }], shippingPrice: 240000 }),
  })
  assert.equal(shipmentCheckout.response.status, 201)
  assert.equal(shipmentCheckout.body.order.shipping, 240000)
  assert.equal(shipmentCheckout.body.order.total, shipmentCheckout.body.order.subtotal + shipmentCheckout.body.order.shipping)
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
  assert.equal(smtpMessages.filter((message) => message.includes('TRACK-123')).length, 1)
  const shipmentAudit = await request('/api/admin/audit-logs', { headers: { Cookie: adminCookie } })
  const trackingAudit = shipmentAudit.body.logs.find((log) => (
    log.action === 'shipment_tracking_updated' && log.entityId === String(shipmentOrder.id)
  ))
  assert.equal(trackingAudit.details.orderNumber, shipmentOrder.orderNumber)
  assert.equal(trackingAudit.details.customerName, 'Readiness Check')
  assert.equal(JSON.stringify(trackingAudit.details).includes(email), false)
  assert.equal(JSON.stringify(trackingAudit.details).includes('Example Street'), false)
  const saveTrackingAgain = await request(`/api/admin/orders/${shipmentOrder.id}/shipment`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ carrier: 'Example courier', trackingNumber: 'TRACK-123', trackingUrl: 'https://tracking.example/track/TRACK-123' }),
  })
  assert.equal(saveTrackingAgain.response.status, 200)
  assert.equal(smtpMessages.filter((message) => message.includes('TRACK-123')).length, 1)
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

  const emailFailureDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const emailFailureOrderId = Number(emailFailureDatabase.prepare(`
    INSERT INTO orders (
      order_number, subtotal, shipping, total, shipping_method, shipping_address,
      payment_method, payment_status, fulfillment_status, customer_email, currency_code
    ) VALUES (?, 1000000, 0, 1000000, 'standard', ?, 'sandbox', 'pending', 'processing', ?, 'IDR')
  `).run(
    `AUR-EMAIL-FAIL-${Date.now()}`,
    JSON.stringify({
      name: 'Email Failure',
      email: 'email-failure@example.com',
      phone: '+62 812 3456 7890',
      address: '1 Example Street',
      district: 'Menteng',
      city: 'Jakarta',
      province: 'DKI Jakarta',
      postalCode: '12345',
      country: 'Indonesia',
    }),
    'email-failure@example.com',
  ).lastInsertRowid)
  emailFailureDatabase.close()
  smtpRejectMessages = true
  const failedShipmentEmail = await request(`/api/admin/orders/${emailFailureOrderId}/shipment`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ carrier: 'Example courier', trackingNumber: 'TRACK-EMAIL-FAIL', trackingUrl: 'https://tracking.example/track/TRACK-EMAIL-FAIL' }),
  })
  smtpRejectMessages = false
  assert.equal(failedShipmentEmail.response.status, 200)
  const failedEmailStateDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const failedEmailState = failedEmailStateDatabase.prepare(`
    SELECT payment_status AS paymentStatus, tracking_number AS trackingNumber,
      shipment_email_sent_at AS emailSentAt
    FROM orders WHERE id = ?
  `).get(emailFailureOrderId)
  assert.equal(failedEmailState.paymentStatus, 'pending')
  assert.equal(failedEmailState.trackingNumber, 'TRACK-EMAIL-FAIL')
  assert.equal(failedEmailState.emailSentAt, null)
  const failedEmailAudit = failedEmailStateDatabase.prepare(`
    SELECT details FROM admin_audit_logs
    WHERE action = 'shipment_email_failed' AND entity_id = ?
  `).get(String(emailFailureOrderId))
  assert.ok(failedEmailAudit)
  assert.equal(failedEmailAudit.details.includes('email-failure@example.com'), false)
  failedEmailStateDatabase.close()
  const resentEmail = await request(`/api/admin/orders/${emailFailureOrderId}/shipment/resend-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: '{}',
  })
  assert.equal(resentEmail.response.status, 200)
  const duplicateResendEmail = await request(`/api/admin/orders/${emailFailureOrderId}/shipment/resend-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: '{}',
  })
  assert.equal(duplicateResendEmail.response.status, 409)
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const failedLogin = await request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rate-limit@example.test', password: 'incorrect-password' }),
    })
    assert.equal(failedLogin.response.status, 401)
  }
  const limitedLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'rate-limit@example.test', password: 'incorrect-password' }),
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
  const orderStatusToken = createHash('sha256').update(String(Date.now())).update('readiness-order-status').digest('hex')
  const stockBefore = database.prepare(`
    SELECT quantity FROM product_inventory WHERE product_id = 1 AND size = 'S'
  `).get().quantity
  const paymentTotal = 6960000
  database.transaction(() => {
    database.prepare(`
      UPDATE product_inventory SET quantity = ? WHERE product_id = 1 AND size = 'S'
    `).run(stockBefore + 3)
    const insertOrder = database.prepare(`
      INSERT INTO orders (
        order_number, user_id, subtotal, shipping, total, shipping_method, shipping_address, shipping_rate_id,
        payment_method, payment_status, midtrans_order_id, midtrans_gross_amount,
        order_status_token_hash, reservation_expires_at, customer_email, currency_code
      ) VALUES (?, NULL, ?, ?, ?, 'carrier', ?, 'jne:reg', 'midtrans', 'pending', ?, ?, ?, ?, ?, 'IDR')
    `)
    const insertItem = database.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, size, quantity)
      VALUES ((SELECT id FROM orders WHERE order_number = ?), 1, 'Sculpted Wool Blazer', 6720000, 'S', 1)
    `)
    const reserveStock = database.prepare(`
      UPDATE product_inventory SET quantity = quantity - 1 WHERE product_id = 1 AND size = 'S'
    `)
    for (const orderId of ['AUR-MIDTRANS-PAID', 'AUR-MIDTRANS-FAILED', 'AUR-MIDTRANS-SHIP-FAIL']) {
      insertOrder.run(
        orderId,
        6720000,
        240000,
        paymentTotal,
        JSON.stringify({
          name: 'Webhook Test',
          email: 'webhook@example.com',
          phone: '+62 812 3456 7890',
          address: '1 Example Street',
          district: 'Menteng',
          city: 'Jakarta',
          province: 'DKI Jakarta',
          postalCode: '12345',
          country: 'Indonesia',
        }),
        orderId,
        paymentTotal,
        orderId === 'AUR-MIDTRANS-PAID' ? createHash('sha256').update(orderStatusToken).digest('hex') : null,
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
  assert.equal(shipmentRequestCounts.get('AUR-MIDTRANS-PAID'), 1)
  assert.equal(smtpMessages.filter((message) => message.includes('WAYBILL-AUR-MIDTRANS-PAID')).length, 1)
  const paidShipmentBody = shipmentBodies.find((body) => body.reference_id === 'AUR-MIDTRANS-PAID')
  assert.equal(paidShipmentBody.origin_address, '1 Warehouse Street, Menteng, Jakarta')
  assert.equal(paidShipmentBody.origin_postal_code, 54321)
  assert.equal(paidShipmentBody.destination_address, '1 Example Street, Menteng, Jakarta, DKI Jakarta')
  assert.equal(paidShipmentBody.destination_postal_code, 12345)

  const failedShipmentNotification = signMidtransNotification({
    order_id: 'AUR-MIDTRANS-SHIP-FAIL',
    status_code: '200',
    gross_amount: `${paymentTotal}.00`,
    transaction_status: 'settlement',
  })
  const failedShipmentWebhook = await request('/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(failedShipmentNotification),
  })
  assert.equal(failedShipmentWebhook.response.status, 200)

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

  const retryOrderNumber = `AUR-RETRY-${Date.now()}`
  const retryOrderDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  retryOrderDatabase.transaction(() => {
    retryOrderDatabase.prepare(`
      INSERT INTO orders (
        order_number, subtotal, shipping, total, shipping_method, shipping_address,
        shipping_rate_id, payment_method, payment_status, fulfillment_status,
        customer_email, currency_code
      ) VALUES (?, 6720000, 240000, 6960000, 'standard', ?, 'jne:reg', 'midtrans', 'paid', 'processing', ?, 'IDR')
    `).run(
      retryOrderNumber,
      JSON.stringify({
        name: 'Retry Customer',
        email: 'retry@example.com',
        phone: '+62 812 3456 7890',
        address: '1 Example Street',
        district: 'Menteng',
        city: 'Jakarta',
        province: 'DKI Jakarta',
        postalCode: '12345',
        country: 'Indonesia',
      }),
      'retry@example.com',
    )
    retryOrderDatabase.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, size, quantity)
      VALUES ((SELECT id FROM orders WHERE order_number = ?), 1, 'Sculpted Wool Blazer', 6720000, 'S', 1)
    `).run(retryOrderNumber)
  })()
  const retryOrder = retryOrderDatabase.prepare('SELECT id FROM orders WHERE order_number = ?').get(retryOrderNumber)
  retryOrderDatabase.close()
  const createdRetryShipment = await request(`/api/admin/orders/${retryOrder.id}/shipment/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: '{}',
  })
  assert.equal(createdRetryShipment.response.status, 200)
  assert.equal(createdRetryShipment.body.alreadyExists, false)
  assert.equal(createdRetryShipment.body.shipment.trackingNumber, `WAYBILL-${retryOrderNumber}`)
  const retryShipmentAgain = await request(`/api/admin/orders/${retryOrder.id}/shipment/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: '{}',
  })
  assert.equal(retryShipmentAgain.response.status, 200)
  assert.equal(retryShipmentAgain.body.alreadyExists, true)
  assert.equal(shipmentRequestCounts.get(retryOrderNumber), 1)

  const checkedDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const paymentOrders = checkedDatabase.prepare(`
    SELECT id, order_number AS orderNumber, payment_status AS paymentStatus,
      fulfillment_status AS fulfillmentStatus, tracking_id AS trackingId,
      shipping_status AS shippingStatus, shipping_error AS shippingError
    FROM orders WHERE midtrans_order_id LIKE 'AUR-MIDTRANS-%'
  `).all()
  const paidOrder = paymentOrders.find((order) => order.orderNumber === 'AUR-MIDTRANS-PAID')
  const failedOrder = paymentOrders.find((order) => order.orderNumber === 'AUR-MIDTRANS-FAILED')
  const shipmentFailureOrder = paymentOrders.find((order) => order.orderNumber === 'AUR-MIDTRANS-SHIP-FAIL')
  const paymentAuditLogs = await request('/api/admin/audit-logs', { headers: { Cookie: sharedAdminCookie } })
  const paidStatusAudit = paymentAuditLogs.body.logs.find((log) => (
    log.action === 'payment_status_changed'
    && log.entityId === String(paidOrder.id)
    && log.details.to === 'paid'
  ))
  assert.equal(paidStatusAudit.details.orderNumber, 'AUR-MIDTRANS-PAID')
  assert.equal(paidStatusAudit.details.customerName, 'Webhook Test')
  assert.equal(JSON.stringify(paidStatusAudit.details).includes('webhook@example.com'), false)
  assert.equal(JSON.stringify(paidStatusAudit.details).includes('Example Street'), false)
  assert.equal(paidOrder.paymentStatus, 'paid')
  assert.equal(paidOrder.fulfillmentStatus, 'processing')
  assert.equal(paidOrder.trackingId, 'TRACKING-AUR-MIDTRANS-PAID')
  assert.equal(paidOrder.shippingStatus, null)
  assert.equal(failedOrder.paymentStatus, 'failed')
  assert.equal(failedOrder.fulfillmentStatus, 'cancelled')
  assert.equal(shipmentFailureOrder.paymentStatus, 'paid')
  assert.equal(shipmentRequestCounts.get('AUR-MIDTRANS-SHIP-FAIL'), 1)
  assert.match(shipmentFailureOrder.shippingError, /Penyedia pengiriman gagal/)
  const retryExistingShipment = await request(`/api/admin/orders/${paidOrder.id}/shipment/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: '{}',
  })
  assert.equal(retryExistingShipment.response.status, 200)
  assert.equal(retryExistingShipment.body.alreadyExists, true)
  assert.equal(shipmentRequestCounts.get('AUR-MIDTRANS-PAID'), 1)
  const resendAlreadySentEmail = await request(`/api/admin/orders/${paidOrder.id}/shipment/resend-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: '{}',
  })
  assert.equal(resendAlreadySentEmail.response.status, 409)
  const orderStatus = await request('/api/order-status', {
    method: 'POST',
    headers: { Cookie: `aureve_order_status=${orderStatusToken}` },
  })
  assert.equal(orderStatus.response.status, 200)
  assert.equal(orderStatus.body.order.paymentStatus, 'paid')
  assert.equal(orderStatus.body.order.orderNumber, 'AUR-MIDTRANS-PAID')
  const missingOrderStatus = await request('/api/order-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'f'.repeat(64) }),
  })
  assert.equal(missingOrderStatus.response.status, 400)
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
      shippingRateId: 'jne:reg',
      shippingRatePrice: 240000,
      shippingPrice: 0,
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

  const manualCancelCheckout = await request('/api/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': '00000000-0000-4000-8000-000000000004',
      Cookie: sharedCustomerCookie,
    },
    body: JSON.stringify({
      items: [{ id: 2, size: 'M', quantity: 1 }],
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
      shippingRateId: 'jne:reg',
      shippingRatePrice: 240000,
      shippingPrice: 0,
      paymentMethod: 'sandbox',
    }),
  })
  assert.equal(manualCancelCheckout.response.status, 201)
  const manualCancelOrder = await request(`/api/admin/orders/${manualCancelCheckout.body.order.id}/cancel`, {
    method: 'POST',
    headers: { Cookie: sharedAdminCookie },
  })
  assert.equal(manualCancelOrder.response.status, 200)
  const duplicateManualCancel = await request(`/api/admin/orders/${manualCancelCheckout.body.order.id}/cancel`, {
    method: 'POST',
    headers: { Cookie: sharedAdminCookie },
  })
  assert.equal(duplicateManualCancel.response.status, 409)
  const afterManualCancelInventory = await request('/api/admin/products', { headers: { Cookie: sharedAdminCookie } })
  assert.equal(afterManualCancelInventory.body.products.find((product) => product.id === 2).stockBySize.M, 3)

  const paidOrderNumber = `AUR-PAID-${Date.now()}`
  const paidDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  paidDatabase.transaction(() => {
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
      paidOrderNumber,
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
    `).run(paidOrderNumber, subtotal)
    paidDatabase.prepare('UPDATE product_inventory SET quantity = quantity - 1, updated_at = CURRENT_TIMESTAMP WHERE product_id = 2 AND size = ?')
      .run('M')
  })()
  paidDatabase.close()

  const paidOrderDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  const paidOrder = paidOrderDatabase.prepare('SELECT id FROM orders WHERE order_number = ?').get(paidOrderNumber)
  paidOrderDatabase.close()
  const rejectPaidCancellation = await request(`/api/admin/orders/${paidOrder.id}/cancel`, {
    method: 'POST',
    headers: { Cookie: sharedAdminCookie },
  })
  assert.equal(rejectPaidCancellation.response.status, 409)
  assert.match(rejectPaidCancellation.body.error, /manually in Midtrans/)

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

test('paid orders cancel shipments first, restore stock once, and record manual refund audit', async () => {
  const database = new Database(resolve(testDirectory, 'app.sqlite'))
  const customerId = database.prepare('SELECT id FROM users WHERE email = ?')
    .get('readiness-check@example.com').id
  const customerSessionToken = randomBytes(32).toString('hex')
  database.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(createHash('sha256').update(customerSessionToken).digest('hex'), customerId, Date.now() + 60_000)
  sharedCustomerCookie = `aureve_session=${customerSessionToken}`
  database.prepare(`
    INSERT INTO products (
      id, name, price, currency_code, category, color, material, audience, sizes, gallery,
      weight_grams, length_cm, width_cm, height_cm, description, is_active
    ) VALUES (
      90, 'Cancellation fixture', 100000, 'IDR', 'Test', 'Black', 'Cotton', 'unisex',
      '["M"]', '["https://images.example.test/cancel.jpg"]', 100, 10, 10, 10, 'Complete test product', 1
    )
  `).run()
  database.prepare(`
    INSERT INTO product_inventory (product_id, size, quantity) VALUES (90, 'M', 10)
  `).run()

  const createPaidOrder = (orderNumber, {
    fulfillmentStatus = 'processing',
    shippingStatus = null,
    trackingNumber = null,
    trackingId = null,
  } = {}) => {
    const insert = database.prepare(`
      INSERT INTO orders (
        order_number, user_id, subtotal, shipping, total, shipping_method, shipping_address,
        shipping_carrier, tracking_number, tracking_id, courier_code, payment_method,
        payment_status, fulfillment_status, shipping_status, currency_code
      ) VALUES (?, ?, 100000, 0, 100000, 'standard', ?, 'JNE', ?, ?, 'jne',
        'midtrans', 'paid', ?, ?, 'IDR')
    `).run(
      orderNumber,
      customerId,
      JSON.stringify({
        name: 'Private Customer',
        email: 'private-customer@example.test',
        phone: '+6281234567890',
        address: '12 Private Road',
        city: 'Jakarta',
        postalCode: '12345',
      }),
      trackingNumber,
      trackingId,
      fulfillmentStatus,
      shippingStatus,
    )
    database.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, size, quantity)
      VALUES (?, 90, 'Cancellation fixture', 100000, 'M', 1)
    `).run(insert.lastInsertRowid)
    database.prepare(`
      UPDATE product_inventory SET quantity = quantity - 1 WHERE product_id = 90 AND size = 'M'
    `).run()
    return insert.lastInsertRowid
  }

  const successOrderId = createPaidOrder('AUR-CANCEL-PAID-SUCCESS', {
    trackingNumber: 'CANCEL-WAYBILL-SUCCESS',
    trackingId: 'TRACKING-CANCEL-SUCCESS',
  })
  const failedOrderId = createPaidOrder('AUR-CANCEL-PAID-FAIL', {
    trackingNumber: 'CANCEL-WAYBILL-FAIL',
    trackingId: 'TRACKING-CANCEL-FAIL',
  })
  const shippedOrderId = createPaidOrder('AUR-CANCEL-PAID-SHIPPED', {
    fulfillmentStatus: 'shipped',
    shippingStatus: 'in_transit',
    trackingNumber: 'CANCEL-WAYBILL-SHIPPED',
    trackingId: 'TRACKING-CANCEL-SHIPPED',
  })
  assert.equal(database.prepare(`
    SELECT quantity FROM product_inventory WHERE product_id = 90 AND size = 'M'
  `).get()?.quantity, 7)
  database.close()

  const requestStart = shipmentCancellationRequests.length
  const invalidCancellationReason = await request(`/api/admin/orders/${successOrderId}/cancel-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({ reason: 'no' }),
  })
  assert.equal(invalidCancellationReason.response.status, 400)
  assert.equal(shipmentCancellationRequests.length, requestStart)

  const successCancellation = await request(`/api/admin/orders/${successOrderId}/cancel-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({ reason: 'Customer requested cancellation' }),
  })
  assert.equal(successCancellation.response.status, 200)
  assert.equal(successCancellation.body.refundStatus, 'pending_manual')
  assert.equal(successCancellation.body.paymentStatus, 'paid')
  assert.equal(successCancellation.body.fulfillmentStatus, 'cancelled')
  assert.equal(shipmentCancellationRequests.length, requestStart + 1)
  assert.equal(shipmentCancellationRequests.at(-1).orderId, 'TRACKING-CANCEL-SUCCESS')
  assert.equal(shipmentCancellationRequests.at(-1).body.cancellation_reason_code, 'others')
  assert.equal(shipmentCancellationRequests.at(-1).body.cancellation_reason, 'Customer requested cancellation')

  const databaseAfterSuccess = new Database(resolve(testDirectory, 'app.sqlite'))
  assert.equal(databaseAfterSuccess.prepare(`
    SELECT quantity FROM product_inventory WHERE product_id = 90 AND size = 'M'
  `).get().quantity, 8)
  const audit = databaseAfterSuccess.prepare(`
    SELECT action, details FROM admin_audit_logs
    WHERE action = 'order_cancelled_paid' AND entity_id = ?
  `).get(String(successOrderId))
  assert.ok(audit)
  assert.equal(audit.action, 'order_cancelled_paid')
  const auditDetails = JSON.parse(audit.details)
  assert.equal(auditDetails.reason, 'Customer requested cancellation')
  assert.equal(auditDetails.orderNumber, 'AUR-CANCEL-PAID-SUCCESS')
  for (const privateValue of ['private-customer@example.test', '+6281234567890', '12 Private Road']) {
    assert.equal(audit.details.includes(privateValue), false)
  }
  databaseAfterSuccess.close()

  const customerOrders = await request('/api/orders', { headers: { Cookie: sharedCustomerCookie } })
  const cancelledCustomerOrder = customerOrders.body.orders.find((order) => order.id === successOrderId)
  assert.equal(cancelledCustomerOrder.refundStatus, 'pending_manual')
  assert.equal(
    getCustomerStatusSteps(cancelledCustomerOrder).message,
    'Pesanan dibatalkan. Pengembalian dana sedang diproses.',
  )

  const duplicateCancellation = await request(`/api/admin/orders/${successOrderId}/cancel-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({ reason: 'Customer requested cancellation again' }),
  })
  assert.equal(duplicateCancellation.response.status, 409)
  const countAfterDuplicate = shipmentCancellationRequests.length
  assert.equal(countAfterDuplicate, requestStart + 1)

  shipmentCancellationFailureIds.add('TRACKING-CANCEL-FAIL')
  const failedCancellation = await request(`/api/admin/orders/${failedOrderId}/cancel-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({ reason: 'Customer asked to stop order' }),
  })
  shipmentCancellationFailureIds.delete('TRACKING-CANCEL-FAIL')
  assert.equal(failedCancellation.response.status, 502)
  assert.match(failedCancellation.body.error, /Status pesanan di toko tidak berubah/)
  const databaseAfterFailure = new Database(resolve(testDirectory, 'app.sqlite'))
  const failedOrder = databaseAfterFailure.prepare(`
    SELECT payment_status AS paymentStatus, fulfillment_status AS fulfillmentStatus,
      refund_status AS refundStatus
    FROM orders WHERE id = ?
  `).get(failedOrderId)
  assert.deepEqual(failedOrder, {
    paymentStatus: 'paid',
    fulfillmentStatus: 'processing',
    refundStatus: null,
  })
  assert.equal(databaseAfterFailure.prepare(`
    SELECT quantity FROM product_inventory WHERE product_id = 90 AND size = 'M'
  `).get().quantity, 8)
  databaseAfterFailure.close()

  const shippedCancellation = await request(`/api/admin/orders/${shippedOrderId}/cancel-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sharedAdminCookie },
    body: JSON.stringify({ reason: 'Customer asked to stop order' }),
  })
  assert.equal(shippedCancellation.response.status, 409)
  assert.equal(shipmentCancellationRequests.some(({ orderId }) => orderId === 'TRACKING-CANCEL-SHIPPED'), false)

  const finalDatabase = new Database(resolve(testDirectory, 'app.sqlite'))
  assert.equal(finalDatabase.prepare(`
    SELECT quantity FROM product_inventory WHERE product_id = 90 AND size = 'M'
  `).get().quantity, 8)
  finalDatabase.prepare('DELETE FROM orders WHERE id IN (?, ?, ?)').run(successOrderId, failedOrderId, shippedOrderId)
  finalDatabase.prepare('DELETE FROM products WHERE id = 90').run()
  finalDatabase.close()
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

test('customer and admin tracking endpoints keep Biteship recipient data private and cache by order', async () => {
  assert.ok(sharedAdminCookie)
  const guestToken = randomBytes(32).toString('hex')
  const tokenHash = createHash('sha256').update(guestToken).digest('hex')
  const database = new Database(resolve(testDirectory, 'app.sqlite'))
  const inserted = database.prepare(`
    INSERT INTO orders (
      order_number, user_id, subtotal, shipping, total, shipping_method, shipping_address,
      shipping_carrier, shipping_service, shipping_rate_id, courier_code, shipping_estimate,
      tracking_number, tracking_url, payment_method, payment_status, order_status_token_hash
    ) VALUES (?, NULL, 6720000, 0, 6720000, 'carrier', ?, 'JNE', 'Regular', 'jne:reg', 'jne',
      '3-6 days', 'WB-PRIVACY-1', 'https://track.biteship.com/', 'midtrans', 'paid', ?)
  `).run(
    'AUR-TRACKING-PRIVACY',
    JSON.stringify({
      name: 'Checkout Customer',
      email: 'checkout@example.test',
      phone: '+6281234500000',
      address: 'Checkout Street',
      district: 'Menteng',
      city: 'Jakarta',
      province: 'DKI Jakarta',
      postalCode: '12345',
      country: 'Indonesia',
    }),
    tokenHash,
  )
  const orderId = Number(inserted.lastInsertRowid)
  database.close()

  const missingToken = await request('/api/orders/AUR-TRACKING-PRIVACY/tracking')
  assert.equal(missingToken.response.status, 401)
  const legacyBearerToken = await request('/api/orders/AUR-TRACKING-PRIVACY/tracking', {
    headers: { Authorization: `Bearer ${guestToken}` },
  })
  assert.equal(legacyBearerToken.response.status, 401)

  const before = trackingRequestPaths.length
  const customerTracking = await request('/api/orders/AUR-TRACKING-PRIVACY/tracking', {
    headers: { Cookie: `aureve_order_status=${guestToken}` },
  })
  assert.equal(customerTracking.response.status, 200)
  assert.equal(customerTracking.body.tracking.label, 'Dalam perjalanan')
  assert.equal(customerTracking.body.tracking.events.length, 1)
  assert.equal(customerTracking.body.tracking.estimatedDelivery, '3-6 days')
  assert.equal(trackingRequestPaths.length, before + 1)

  const cachedTracking = await request('/api/orders/AUR-TRACKING-PRIVACY/tracking', {
    headers: { Cookie: `aureve_order_status=${guestToken}` },
  })
  assert.equal(cachedTracking.response.status, 200)
  assert.equal(trackingRequestPaths.length, before + 1)

  const adminRefresh = await request(`/api/admin/orders/${orderId}/tracking/refresh`, {
    method: 'POST',
    headers: { Cookie: sharedAdminCookie },
    body: '{}',
  })
  assert.equal(adminRefresh.response.status, 200)
  assert.equal(adminRefresh.body.refreshed, true)
  assert.equal(trackingRequestPaths.length, before + 2)

  const trackingPayload = JSON.stringify([customerTracking.body, cachedTracking.body, adminRefresh.body])
  for (const privateValue of [
    'Receiver Private Name',
    '+628111222333',
    '99 Secret Road',
    'driver_phone',
    'readiness-only-biteship-fixture',
  ]) {
    assert.equal(trackingPayload.includes(privateValue), false)
  }
  const saved = new Database(resolve(testDirectory, 'app.sqlite'))
  assert.equal(saved.prepare('SELECT COUNT(*) AS count FROM shipment_tracking_events WHERE order_id = ?').get(orderId).count, 1)
  assert.equal(saved.prepare(`
    SELECT COUNT(*) AS count FROM admin_audit_logs
    WHERE entity_id = ? AND action = 'shipping_tracking_refreshed'
  `).get(String(orderId)).count, 1)
  saved.close()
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
  assert.match(result.stderr, /APP_BASE_URL/)
  assert.match(result.stderr, /ADMIN_PASSWORD/)
  assert.equal(result.stderr.includes('CHANGE_ME'), false)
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
  assert.match(result.stderr, /ADMIN_EMAIL/)
  assert.match(result.stderr, /ADMIN_PASSWORD/)
  assert.equal(existsSync(databasePath), false)
})

test('production API limits request bodies, hides powered-by, and uses secure lax admin cookies', async () => {
  const databasePath = resolve(testDirectory, 'production-security.sqlite')
  const port = await getAvailablePort()
  const productionUrl = `http://127.0.0.1:${port}`
  const processEnvironment = {
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_PATH: databasePath,
    API_PORT: String(port),
    ADMIN_EMAIL: 'admin@aureve.test',
    ADMIN_PASSWORD: 'StrongAdminPassword_2026',
    APP_BASE_URL: 'https://store.aureve.test',
    SMTP_HOST: 'smtp.aureve.test',
    SMTP_PORT: '587',
    SMTP_USER: 'mailer',
    SMTP_PASSWORD: 'mail-secret',
    MAIL_FROM: 'AUREVE <no-reply@aureve.test>',
    MIDTRANS_SERVER_KEY: 'SB-sandbox-fixture',
    MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret-fixture',
    MIDTRANS_IS_PRODUCTION: 'false',
    SHIPPING_PROVIDER: 'none',
    SHIPPING_API_KEY: '',
    TRUST_PROXY_HOPS: '1',
  }
  const productionProcess = spawn(process.execPath, ['server/index.js'], {
    cwd: projectDirectory,
    env: processEnvironment,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  productionProcess.stdout.on('data', (chunk) => { output += chunk.toString() })
  productionProcess.stderr.on('data', (chunk) => { output += chunk.toString() })

  try {
    let healthy = false
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (productionProcess.exitCode !== null) break
      try {
        const response = await fetch(`${productionUrl}/api/health`)
        if (response.ok) {
          healthy = true
          assert.deepEqual(await response.json(), { status: 'ok' })
          assert.equal(response.headers.get('x-powered-by'), null)
          break
        }
      } catch {
        await delay(50)
      }
    }
    assert.equal(healthy, true, `Production API did not start:\n${output}`)

    const malformed = await fetch(`${productionUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    })
    assert.equal(malformed.status, 400)
    const malformedBody = await malformed.json()
    assert.deepEqual(Object.keys(malformedBody).sort(), ['code', 'error'])
    assert.equal(JSON.stringify(malformedBody).includes('SyntaxError'), false)

    const oversized = await fetch(`${productionUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a'.repeat(110000) }),
    })
    assert.equal(oversized.status, 413)
    assert.deepEqual(Object.keys(await oversized.json()).sort(), ['code', 'error'])

    const invalidLoginField = await fetch(`${productionUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@aureve.test', password: 12345 }),
    })
    assert.equal(invalidLoginField.status, 400)

    const login = await fetch(`${productionUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@aureve.test', password: 'StrongAdminPassword_2026' }),
    })
    assert.equal(login.status, 200)
    const setCookie = login.headers.get('set-cookie')
    assert.match(setCookie, /HttpOnly/i)
    assert.match(setCookie, /Secure/i)
    assert.match(setCookie, /SameSite=Lax/i)
    const adminCookie = setCookie.split(';', 1)[0]
    const sessionToken = adminCookie.split('=')[1]
    const sessionDatabase = new Database(databasePath)
    assert.equal(sessionDatabase.prepare('SELECT COUNT(*) AS count FROM sessions WHERE token_hash = ?')
      .get(createHash('sha256').update(sessionToken).digest('hex')).count, 1)
    sessionDatabase.close()

    const logout = await fetch(`${productionUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    })
    assert.equal(logout.status, 200)
    const afterLogoutDatabase = new Database(databasePath)
    assert.equal(afterLogoutDatabase.prepare('SELECT COUNT(*) AS count FROM sessions WHERE token_hash = ?')
      .get(createHash('sha256').update(sessionToken).digest('hex')).count, 0)
    afterLogoutDatabase.close()
  } finally {
    productionProcess.kill('SIGTERM')
    await new Promise((resolveExit) => {
      if (productionProcess.exitCode !== null) return resolveExit()
      productionProcess.once('exit', resolveExit)
    })
  }
})
