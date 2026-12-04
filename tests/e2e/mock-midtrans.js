import process from 'node:process'

if (process.env.NODE_ENV !== 'test') {
  throw new Error('The local Midtrans mock can only run in the test environment.')
}

const nativeFetch = globalThis.fetch
const snapEndpoint = 'https://app.sandbox.midtrans.com/snap/v1/transactions'
const sandboxOrigin = 'https://app.sandbox.midtrans.com'

globalThis.fetch = async (input, options) => {
  const requestUrl = typeof input === 'string'
    ? input
    : input instanceof URL ? input.href : input.url
  if (requestUrl !== snapEndpoint) return nativeFetch(input, options)

  const transaction = JSON.parse(options.body)
  const orderNumber = transaction?.transaction_details?.order_id
  const grossAmount = transaction?.transaction_details?.gross_amount
  if (typeof orderNumber !== 'string' || !Number.isSafeInteger(grossAmount)) {
    return new Response(JSON.stringify({ error: 'Invalid E2E payment request.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const redirect = new URL('/snap/v1/transactions/e2e', sandboxOrigin)
  redirect.searchParams.set('order_id', orderNumber)
  redirect.searchParams.set('gross_amount', grossAmount.toFixed(2))
  return new Response(JSON.stringify({
    token: 'e2e-sandbox-payment-token',
    redirect_url: redirect.toString(),
  }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  })
}
