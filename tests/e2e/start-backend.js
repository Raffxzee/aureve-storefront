import { spawn } from 'node:child_process'
import process from 'node:process'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const databasePath = process.env.E2E_DATABASE_PATH
const databaseRelativePath = databasePath ? relative(tmpdir(), databasePath) : '..'
if (!databasePath || databaseRelativePath.startsWith('..')) {
  throw new Error('E2E backend must use a database inside the temporary test directory.')
}

const environment = {
  NODE_ENV: 'test',
  API_PORT: process.env.E2E_API_PORT,
  DATABASE_PATH: databasePath,
  APP_BASE_URL: process.env.E2E_BASE_URL,
  ADMIN_EMAIL: process.env.E2E_ADMIN_EMAIL,
  ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD,
  MIDTRANS_SERVER_KEY: 'SB-Mid-server-e2e-only',
  MIDTRANS_SIGNATURE_SECRET_KEY: process.env.E2E_MIDTRANS_SIGNATURE_SECRET,
  MIDTRANS_IS_PRODUCTION: 'false',
  SHIPPING_PROVIDER: 'biteship',
  SHIPPING_API_KEY: 'e2e-biteship-key',
  SHIPPING_BASE_URL: process.env.E2E_SHIPPING_BASE_URL,
  SHIPPING_ORIGIN_CONTACT_NAME: 'AUREVE E2E Warehouse',
  SHIPPING_ORIGIN_CONTACT_PHONE: '+62000000000',
  SHIPPING_ORIGIN_ADDRESS: 'Alamat uji',
  SHIPPING_ORIGIN_CITY: 'Jakarta',
  SHIPPING_ORIGIN_DISTRICT: 'Menteng',
  SHIPPING_ORIGIN_POSTAL_CODE: '10110',
  SHIPPING_COURIERS: 'jne',
  SMTP_HOST: process.env.E2E_MAILPIT_SMTP_HOST,
  SMTP_PORT: process.env.E2E_MAILPIT_SMTP_PORT,
  SMTP_SECURE: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  MAIL_FROM: 'AUREVE E2E <no-reply@aureve.test>',
  TRUST_PROXY_HOPS: '0',
  ORDER_RESERVATION_MINUTES: '60',
  ALLOWED_ORIGINS: process.env.E2E_BASE_URL,
}

const mockMidtransPath = join(projectDirectory, 'tests/e2e/mock-midtrans.js')
const appPath = join(projectDirectory, 'server/index.js')
const server = spawn(process.execPath, ['--import', mockMidtransPath, appPath], {
  cwd: projectDirectory,
  env: environment,
  stdio: 'inherit',
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal))
}

server.on('error', (error) => {
  console.error('E2E backend failed to start.', error)
  process.exitCode = 1
})
server.on('exit', (code, signal) => {
  process.exitCode = signal ? 1 : code ?? 1
})
