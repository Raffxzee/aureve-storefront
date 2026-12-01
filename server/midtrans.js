import { createHash, timingSafeEqual } from 'node:crypto'

export function validateMidtransServerKey(serverKey, isProduction) {
  if (!serverKey) return
  const isSandboxKey = serverKey.startsWith('SB-')
  if (isProduction && isSandboxKey) {
    throw new Error('Production Midtrans configuration cannot use a sandbox server key.')
  }
  if (!isProduction && !isSandboxKey) {
    throw new Error('Sandbox Midtrans configuration requires a server key that starts with SB-.')
  }
}

export function verifyMidtransSignature(notification, signatureSecretKey) {
  if (!notification || typeof notification !== 'object' || typeof signatureSecretKey !== 'string' || !signatureSecretKey) {
    return false
  }
  const { order_id: orderId, status_code: statusCode, gross_amount: grossAmount, signature_key: signatureKey } = notification
  const normalizedStatusCode = typeof statusCode === 'string'
    ? statusCode
    : Number.isSafeInteger(statusCode) ? String(statusCode) : ''
  const normalizedGrossAmount = typeof grossAmount === 'string'
    ? grossAmount
    : Number.isSafeInteger(grossAmount) ? String(grossAmount) : ''
  if (typeof orderId !== 'string' || !orderId || !normalizedStatusCode || !normalizedGrossAmount
    || typeof signatureKey !== 'string' || !/^[a-f0-9]{128}$/i.test(signatureKey)) {
    return false
  }
  const expectedSignature = createHash('sha512')
    .update(`${orderId}${normalizedStatusCode}${normalizedGrossAmount}${signatureSecretKey}`)
    .digest()
  return timingSafeEqual(expectedSignature, Buffer.from(signatureKey, 'hex'))
}

export function mapMidtransTransactionStatus(transactionStatus, fraudStatus) {
  if (transactionStatus === 'settlement' || (transactionStatus === 'capture' && fraudStatus === 'accept')) {
    return 'paid'
  }
  if (['expire', 'cancel', 'deny', 'failure'].includes(transactionStatus)
    || (transactionStatus === 'capture' && fraudStatus === 'deny')) {
    return 'failed'
  }
  return 'pending'
}

export function parseMidtransGrossAmount(grossAmount) {
  const amountString = typeof grossAmount === 'number' && Number.isSafeInteger(grossAmount)
    ? String(grossAmount)
    : typeof grossAmount === 'string' ? grossAmount : ''
  if (!/^(?:0|[1-9]\d*)(?:\.00)?$/.test(amountString)) return null
  const amount = Number(amountString.replace(/\.00$/, ''))
  return Number.isSafeInteger(amount) ? amount : null
}
