import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import Database from 'better-sqlite3'
import { expect, test } from '@playwright/test'

let runtime

test.beforeAll(async ({ browser }, testInfo) => {
  void browser
  runtime = JSON.parse(await readFile(testInfo.config.metadata.runtimeConfigPath, 'utf8'))
  await expect.poll(async () => {
    try {
      return (await fetch(`${runtime.mailpitURL}/api/v1/info`)).ok
    } catch {
      return false
    }
  }, {
    timeout: 30_000,
    message: 'Mailpit must be available at the configured E2E URL.',
  }).toBe(true)

  const database = new Database(runtime.databasePath)
  try {
    const product = database.prepare(`
      UPDATE products
      SET description = 'A considered test product.',
        weight_grams = 500, length_cm = 30, width_cm = 20, height_cm = 10
      WHERE id = 1
    `).run()
    assert.equal(product.changes, 1, 'The isolated database should contain the seeded test product.')
    database.prepare('UPDATE product_inventory SET quantity = 12 WHERE product_id = 1 AND size = ?').run('M')
  } finally {
    database.close()
  }
}, 60_000)

async function waitForEmailLink(recipient, subjectFragment, queryKey) {
  let email
  await expect.poll(async () => {
    const response = await fetch(`${runtime.mailpitURL}/api/v1/messages?limit=100`)
    if (!response.ok) return false
    const { messages = [] } = await response.json()
    email = messages.find((message) => {
      const recipients = Array.isArray(message.To) ? message.To : []
      return message.Subject?.includes(subjectFragment)
        && recipients.some((entry) => (entry.Address || entry).toLowerCase() === recipient)
    })
    return Boolean(email)
  }, {
    timeout: 30_000,
    message: `Mailpit should receive the ${subjectFragment} email.`,
  }).toBe(true)

  const response = await fetch(`${runtime.mailpitURL}/api/v1/message/${encodeURIComponent(email.ID)}`)
  expect(response.ok).toBe(true)
  const message = await response.json()
  const content = `${message.Text || ''}\n${message.HTML || ''}`.replaceAll('&amp;', '&')
  const link = (content.match(/https?:\/\/[^\s"'<>]+/g) || [])
    .map((value) => value.replace(/[),.]+$/, ''))
    .find((value) => new URL(value).searchParams.has(queryKey))
  expect(link, `${subjectFragment} should contain a link with ${queryKey}.`).toBeTruthy()
  return link
}

test('customer account, purchase, password recovery, admin tracking, and guest access', async ({ browser, page }) => {
  const customerName = 'E2E Customer'
  const customerEmail = `customer-${randomUUID()}@aureve.test`
  const initialPassword = randomBytes(18).toString('base64url')
  const replacementPassword = randomBytes(18).toString('base64url')
  let orderNumber = ''

  await page.goto(runtime.baseURL)
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('button', { name: 'New to AUREVÉ? Create an account' }).click()
  await page.getByLabel('Full name').fill(customerName)
  await page.getByLabel('Email address').fill(customerEmail)
  await page.getByLabel('Password').fill(initialPassword)
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Account created.')

  const verificationLink = await waitForEmailLink(customerEmail, 'Verify your AUREVÉ account', 'verifyEmail')
  await page.goto(verificationLink)
  await expect(page.getByText('Email verified. You can now sign in.')).toBeVisible()

  await page.getByLabel('Email address').fill(customerEmail)
  await page.getByLabel('Password').fill(initialPassword)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: `Account for ${customerName}` })).toBeVisible()

  await page.getByRole('button', { name: 'Women', exact: true }).first().click()
  await page.getByRole('button', { name: 'Sculpted Wool Blazer', exact: true }).last().click()
  await page.getByRole('button', { name: /^M,/ }).click()
  await page.getByRole('button', { name: 'Tambahkan ke bag' }).click()
  await page.getByRole('button', { name: 'Lanjut ke checkout' }).click()

  await page.getByLabel('Nama depan').fill('E2E')
  await page.getByLabel('Nama belakang').fill('Customer')
  await page.getByLabel('Alamat email').fill(customerEmail)
  await page.getByLabel('Nomor telepon').fill('+6281234567890')
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()

  await page.getByLabel('Alamat jalan, nomor, RT/RW').fill('Jalan Uji E2E Nomor 10')
  await page.getByLabel('Kecamatan').fill('Menteng')
  await page.getByLabel('Kota').fill('Jakarta')
  await page.getByLabel('Provinsi').fill('DKI Jakarta')
  await page.getByLabel('Kode pos').fill('10110')
  const shippingRate = page.getByRole('button', { name: /JNE.*Regular/ })
  await expect(shippingRate).toBeVisible()
  await shippingRate.click()
  await page.getByRole('button', { name: 'Lanjut', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Pembayaran aman' })).toBeVisible()

  await page.route('https://app.sandbox.midtrans.com/snap/v1/transactions/**', async (route) => {
    const paymentUrl = new URL(route.request().url())
    orderNumber = paymentUrl.searchParams.get('order_id') || ''
    expect(orderNumber).toMatch(/^AUR-[A-F0-9]+$/)
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body>
        <h1>Sandbox payment</h1>
        <p>${orderNumber}</p>
        <form action="/e2e-settle" method="get">
          <input type="hidden" name="order_id" value="${orderNumber}">
          <input type="hidden" name="gross_amount" value="${paymentUrl.searchParams.get('gross_amount')}">
          <button type="submit">Bayar di sandbox</button>
        </form>
      </body></html>`,
    })
  })
  await page.route('https://app.sandbox.midtrans.com/e2e-settle**', async (route) => {
    const paymentUrl = new URL(route.request().url())
    const orderId = paymentUrl.searchParams.get('order_id')
    const grossAmount = paymentUrl.searchParams.get('gross_amount')
    const statusCode = '200'
    const signature = createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${runtime.midtransSignatureSecret}`)
      .digest('hex')
    const response = await fetch(`${runtime.apiURL}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: orderId,
        status_code: statusCode,
        gross_amount: grossAmount,
        signature_key: signature,
        transaction_status: 'settlement',
        fraud_status: 'accept',
      }),
    })
    const responseBody = await response.json()
    expect(response.ok, JSON.stringify(responseBody)).toBe(true)
    await route.fulfill({
      status: 302,
      headers: { Location: `${runtime.baseURL}/?view=order-status` },
    })
  })

  await page.getByRole('button', { name: 'Bayar sekarang' }).click()
  await page.getByRole('button', { name: 'Bayar di sandbox' }).click()
  await expect(page.getByRole('heading', { name: 'Pembayaran diterima' })).toBeVisible()
  await expect(page.getByText(`Nomor pesanan · ${orderNumber}`)).toBeVisible()

  await page.getByRole('button', { name: `Account for ${customerName}` }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await page.getByLabel('Email address').fill(customerEmail)
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByRole('status')).toContainText('password reset instructions have been sent')

  const resetLink = await waitForEmailLink(customerEmail, 'Reset your AUREVÉ password', 'resetPassword')
  await page.goto(resetLink)
  await page.getByLabel('New password', { exact: true }).fill(replacementPassword)
  await page.getByLabel('Confirm new password').fill(replacementPassword)
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page.getByText('Password updated. Please sign in with your new password.')).toBeVisible()
  await page.getByLabel('Email address').fill(customerEmail)
  await page.getByLabel('Password').fill(replacementPassword)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: `Account for ${customerName}` })).toBeVisible()

  const adminContext = await browser.newContext()
  const adminPage = await adminContext.newPage()
  await adminPage.goto(`${runtime.baseURL}/admin`)
  await adminPage.getByLabel('Admin email').fill(runtime.adminEmail)
  await adminPage.getByLabel('Admin password').fill(runtime.adminPassword)
  await adminPage.getByRole('button', { name: 'Sign in to CMS' }).click()
  await expect(adminPage.getByRole('heading', { name: 'Content studio' })).toBeVisible()
  await adminPage.getByRole('tab', { name: /^Orders/ }).click()
  await adminPage.getByRole('searchbox', { name: 'Search CMS orders' }).fill(orderNumber)
  const orderRow = adminPage.getByText(orderNumber).locator('xpath=ancestor::tr')
  await expect(orderRow.getByText('paid', { exact: true })).toBeVisible()
  await orderRow.getByRole('button', { name: 'View details' }).click()
  const trackingPanel = adminPage.getByRole('region', { name: 'Shipment tracking' })
  await expect(trackingPanel.getByText(`E2E-${orderNumber}`)).toBeVisible()
  await trackingPanel.getByRole('button', { name: 'Perbarui sekarang' }).click()
  await expect(adminPage.getByText('Riwayat pengiriman diperbarui.')).toBeVisible()
  await expect(trackingPanel.getByText('Paket dijemput di gudang uji')).toBeVisible()

  const guestContext = await browser.newContext()
  const guestResponse = await guestContext.request.get(`${runtime.baseURL}/api/orders/${orderNumber}/tracking`)
  expect(guestResponse.status()).toBe(401)
  await guestContext.close()
  await adminContext.close()
})
