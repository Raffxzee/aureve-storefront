import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import {
  mapMidtransTransactionStatus,
  parseMidtransGrossAmount,
  validateMidtransServerKey,
  verifyMidtransSignature,
} from '../server/midtrans.js'

const signatureSecret = 'test-only-not-a-real-credential'

function signNotification(notification, secret = signatureSecret) {
  return createHash('sha512')
    .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${secret}`)
    .digest('hex')
}

test('Midtrans server keys must match the configured environment', () => {
  assert.doesNotThrow(() => validateMidtransServerKey('', false))
  assert.doesNotThrow(() => validateMidtransServerKey('SB-test-fixture', false))
  assert.throws(() => validateMidtransServerKey('production-test-fixture', false), /starts with SB-/)
  assert.doesNotThrow(() => validateMidtransServerKey('production-test-fixture', true))
  assert.throws(() => validateMidtransServerKey('SB-test-fixture', true), /cannot use a sandbox server key/)
})

test('Midtrans signatures are verified using the signature secret', () => {
  const notification = {
    order_id: 'AUR-TEST-ORDER',
    status_code: '200',
    gross_amount: '12345.00',
  }
  const signedNotification = { ...notification, signature_key: signNotification(notification) }

  assert.equal(verifyMidtransSignature(signedNotification, signatureSecret), true)
  assert.equal(verifyMidtransSignature(signedNotification, 'different-test-secret'), false)
  assert.equal(verifyMidtransSignature({ ...signedNotification, gross_amount: '12346.00' }, signatureSecret), false)
  assert.equal(verifyMidtransSignature({ ...signedNotification, signature_key: 'invalid' }, signatureSecret), false)
})

test('Midtrans transaction statuses map to existing payment outcomes', () => {
  assert.equal(mapMidtransTransactionStatus('settlement'), 'paid')
  assert.equal(mapMidtransTransactionStatus('capture', 'accept'), 'paid')
  assert.equal(mapMidtransTransactionStatus('capture', 'challenge'), 'pending')
  for (const status of ['expire', 'cancel', 'deny', 'failure']) {
    assert.equal(mapMidtransTransactionStatus(status), 'failed')
  }
  assert.equal(mapMidtransTransactionStatus('pending'), 'pending')
  assert.equal(mapMidtransTransactionStatus('unknown'), 'pending')
})

test('Midtrans gross amounts must be whole rupiah values', () => {
  assert.equal(parseMidtransGrossAmount('12345.00'), 12345)
  assert.equal(parseMidtransGrossAmount('12345'), 12345)
  assert.equal(parseMidtransGrossAmount('12345.50'), null)
  assert.equal(parseMidtransGrossAmount('invalid'), null)
})
