import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import process from 'node:process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const testDataDirectory = mkdtempSync(join(tmpdir(), 'aureve-storefront-e2e-'))

async function getFreePort() {
  const server = createServer()
  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const { port } = server.address()
  await new Promise((resolveClose, reject) => {
    server.close((error) => error ? reject(error) : resolveClose())
  })
  return port
}

function assertLoopback(host, name) {
  const normalizedHost = host.replace(/^\[|\]$/g, '')
  if (!['localhost', '127.0.0.1', '::1'].includes(normalizedHost)) {
    throw new Error(`${name} must point to a local test service.`)
  }
}

const [apiPort, webPort, shippingPort] = await Promise.all([
  getFreePort(),
  getFreePort(),
  getFreePort(),
])
const baseURL = `http://127.0.0.1:${webPort}`
const apiURL = `http://127.0.0.1:${apiPort}`
const shippingURL = `http://127.0.0.1:${shippingPort}`
const mailpitURL = new URL(process.env.E2E_MAILPIT_URL || 'http://127.0.0.1:8025')
const mailpitSmtpHost = process.env.E2E_MAILPIT_SMTP_HOST || '127.0.0.1'
const mailpitSmtpPort = Number(process.env.E2E_MAILPIT_SMTP_PORT || 1025)
assertLoopback(mailpitURL.hostname, 'E2E_MAILPIT_URL')
assertLoopback(mailpitSmtpHost, 'E2E_MAILPIT_SMTP_HOST')
if (mailpitURL.protocol !== 'http:') throw new Error('E2E_MAILPIT_URL must use HTTP on the local test network.')
if (!Number.isInteger(mailpitSmtpPort) || mailpitSmtpPort < 1 || mailpitSmtpPort > 65535) {
  throw new Error('E2E_MAILPIT_SMTP_PORT must be a valid TCP port.')
}

const adminEmail = `admin-${randomUUID()}@aureve.test`
const adminPassword = randomBytes(24).toString('base64url')
const midtransSignatureSecret = randomBytes(32).toString('hex')
const databasePath = join(testDataDirectory, 'aureve-e2e.sqlite')

const runtimeConfigPath = join(testDataDirectory, 'runtime.json')
writeFileSync(runtimeConfigPath, JSON.stringify({
  baseURL,
  apiURL,
  databasePath,
  mailpitURL: mailpitURL.origin,
  adminEmail,
  adminPassword,
  midtransSignatureSecret,
  testDataDirectory,
}))

const backendEnvironment = {
  E2E_BASE_URL: baseURL,
  E2E_API_PORT: String(apiPort),
  E2E_DATABASE_PATH: databasePath,
  E2E_ADMIN_EMAIL: adminEmail,
  E2E_ADMIN_PASSWORD: adminPassword,
  E2E_MIDTRANS_SIGNATURE_SECRET: midtransSignatureSecret,
  E2E_MAILPIT_SMTP_HOST: mailpitSmtpHost,
  E2E_MAILPIT_SMTP_PORT: String(mailpitSmtpPort),
  E2E_SHIPPING_BASE_URL: shippingURL,
}

export default defineConfig({
  metadata: { runtimeConfigPath, testDataDirectory },
  testDir: resolve(projectDirectory, 'tests/e2e'),
  testMatch: '**/*.e2e.js',
  outputDir: join(testDataDirectory, 'playwright-results'),
  globalTeardown: resolve(projectDirectory, 'tests/e2e/global-teardown.js'),
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL,
    browserName: 'chromium',
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node tests/e2e/start-backend.js',
      cwd: projectDirectory,
      url: `${apiURL}/api/health`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: backendEnvironment,
    },
    {
      command: 'node tests/e2e/mock-biteship.js',
      cwd: projectDirectory,
      url: `${shippingURL}/health`,
      timeout: 30_000,
      reuseExistingServer: false,
      env: { E2E_SHIPPING_MOCK_PORT: String(shippingPort) },
    },
    {
      command: `npx vite --config tests/e2e/vite.config.js --host 127.0.0.1 --port ${webPort} --strictPort`,
      cwd: projectDirectory,
      url: baseURL,
      timeout: 60_000,
      reuseExistingServer: false,
      env: {
        E2E_WEB_PORT: String(webPort),
        E2E_API_PORT: String(apiPort),
      },
    },
  ],
})
