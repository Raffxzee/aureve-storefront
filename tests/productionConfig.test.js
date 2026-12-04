import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getProductionConfigErrors } from '../server/productionConfig.js'

const validProductionEnvironment = {
  NODE_ENV: 'production',
  APP_BASE_URL: 'https://store.aureve.test',
  ADMIN_EMAIL: 'admin@aureve.test',
  ADMIN_PASSWORD: 'StrongAdminPassword_2026',
  SMTP_HOST: 'smtp.aureve.test',
  SMTP_USER: 'mailer',
  SMTP_PASSWORD: 'mail-secret',
  SMTP_PORT: '587',
  MAIL_FROM: 'AUREVE <no-reply@aureve.test>',
  MIDTRANS_IS_PRODUCTION: 'false',
  MIDTRANS_SERVER_KEY: 'SB-sandbox-fixture',
  SHIPPING_PROVIDER: 'none',
  SHIPPING_API_KEY: '',
}

test('production configuration accepts valid values without exposing them', () => {
  assert.deepEqual(getProductionConfigErrors(validProductionEnvironment), [])
})

test('production startup validation identifies invalid variable names only', () => {
  const invalidCases = [
    ['APP_BASE_URL', { APP_BASE_URL: 'http://store.aureve.test' }],
    ['ADMIN_EMAIL', { ADMIN_EMAIL: 'CHANGE_ME_admin@your-domain.com' }],
    ['ADMIN_PASSWORD', { ADMIN_PASSWORD: '' }],
    ['ADMIN_PASSWORD', { ADMIN_PASSWORD: 'short' }],
    ['ADMIN_PASSWORD', { ADMIN_PASSWORD: 'A'.repeat(73) }],
    ['ADMIN_PASSWORD', { ADMIN_PASSWORD: 'AureveDemo2026!' }],
    ['SMTP_HOST', { SMTP_HOST: '' }],
    ['SMTP_USER', { SMTP_USER: '' }],
    ['SMTP_PASSWORD', { SMTP_PASSWORD: '' }],
    ['MAIL_FROM', { MAIL_FROM: '' }],
    ['MIDTRANS_SERVER_KEY', { MIDTRANS_IS_PRODUCTION: 'true', MIDTRANS_SERVER_KEY: 'SB-production-fixture' }],
    ['MIDTRANS_SERVER_KEY', { MIDTRANS_IS_PRODUCTION: 'false', MIDTRANS_SERVER_KEY: 'production-fixture' }],
    ['SHIPPING_API_KEY', { SHIPPING_PROVIDER: 'biteship', SHIPPING_API_KEY: '' }],
  ]

  for (const [expectedVariable, overrides] of invalidCases) {
    const invalidSecret = 'SECRET_VALUE_MUST_NOT_BE_PRINTED_123'
    const errors = getProductionConfigErrors({
      ...validProductionEnvironment,
      ...overrides,
      ADMIN_PASSWORD: overrides.ADMIN_PASSWORD ?? invalidSecret,
    })
    assert.ok(errors.includes(expectedVariable), `${expectedVariable} should be rejected`)
    assert.equal(errors.join(' ').includes(invalidSecret), false)
  }
})

test('production configuration checks are skipped outside production', () => {
  assert.deepEqual(getProductionConfigErrors({ NODE_ENV: 'test' }), [])
})
