import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CUSTOMER_STATUS_COLORS,
  getContrastRatio,
  getCustomerStatusSteps,
  getRemainingForFreeShipping,
  mapCheckoutError,
} from '../src/customerStatus.js'

test('customer order status maps fulfillment and shipping progress into a clear timeline', () => {
  const cases = [
    [{ fulfillmentStatus: 'processing' }, 'processing'],
    [{ fulfillmentStatus: 'packed' }, 'packed'],
    [{ fulfillmentStatus: 'processing', shippingStatus: 'picked_up' }, 'picked_up'],
    [{ fulfillmentStatus: 'packed', shippingStatus: 'in_transit' }, 'in_transit'],
    [{ fulfillmentStatus: 'shipped' }, 'in_transit'],
    [{ shippingStatus: 'delivered' }, 'delivered'],
    [{ fulfillmentStatus: 'delivered' }, 'delivered'],
    [{ fulfillmentStatus: 'processing', shippingStatus: 'dropping_off' }, 'in_transit'],
  ]

  for (const [order, currentStepId] of cases) {
    const result = getCustomerStatusSteps(order)
    assert.equal(result.currentStepId, currentStepId)
    assert.equal(result.steps.find(({ state }) => state === 'active')?.id, currentStepId)
    assert.equal(result.steps.some(({ id }) => id === 'dropping_off'), false)
  }
})

test('cancelled, returned, failed-payment, and unknown orders use customer-friendly status messages', () => {
  const cases = [
    [{ fulfillmentStatus: 'cancelled' }, 'cancelled', 'Pesanan ini dibatalkan.'],
    [{ shippingStatus: 'cancelled' }, 'cancelled', 'Pesanan ini dibatalkan.'],
    [{ paymentStatus: 'cancelled' }, 'cancelled', 'Pesanan ini dibatalkan.'],
    [{ shippingStatus: 'returned' }, 'returned', 'Paket dikembalikan kepada pengirim. Hubungi kami jika perlu bantuan.'],
    [{ paymentStatus: 'expired' }, 'payment_failed', 'Pembayaran belum berhasil diselesaikan.'],
    [{ fulfillmentStatus: 'unmapped' }, 'unknown', 'Status pengiriman sedang diperbarui. Silakan periksa kembali nanti.'],
    [{ shippingStatus: 'unknown_provider_state' }, 'unknown', 'Status pengiriman sedang diperbarui. Silakan periksa kembali nanti.'],
  ]

  for (const [order, status, message] of cases) {
    const result = getCustomerStatusSteps(order)
    assert.equal(result.status, status)
    assert.equal(result.message, message)
    assert.equal(result.message.includes('unknown_provider_state'), false)
    assert.equal(result.message.includes('unmapped'), false)
  }
  assert.equal(
    getCustomerStatusSteps({ fulfillmentStatus: 'cancelled', refundStatus: 'pending_manual' }).message,
    'Pesanan dibatalkan. Pengembalian dana sedang diproses.',
  )
})

test('checkout errors are translated to concise Indonesian guidance', () => {
  assert.equal(
    mapCheckoutError({ status: 400, data: { missingFields: ['address', 'postalCode'] } }),
    'Lengkapi alamat jalan dan kode pos.',
  )
  assert.equal(
    mapCheckoutError({ status: 400, missingFields: ['contactName', 'contactPhone'] }),
    'Lengkapi nama lengkap dan nomor telepon.',
  )
  assert.equal(
    mapCheckoutError({ status: 429 }),
    'Terlalu banyak permintaan. Coba lagi beberapa saat lagi.',
  )
  assert.equal(
    mapCheckoutError({ status: 502 }),
    'Pengiriman sedang tidak tersedia. Coba lagi nanti atau hubungi kami.',
  )
  assert.equal(
    mapCheckoutError({ status: 503, data: { missingFields: ['SHIPPING_API_KEY'] } }),
    'Pengiriman sedang tidak tersedia. Coba lagi nanti atau hubungi kami.',
  )
  assert.equal(
    mapCheckoutError({ status: 400, data: { error: 'Complete all contact and delivery details.' } }),
    'Periksa kembali nama, kontak, dan alamat pengiriman.',
  )
})

test('free-shipping remainder is derived from the configured threshold', () => {
  assert.equal(getRemainingForFreeShipping(7200000), 800000)
  assert.equal(getRemainingForFreeShipping(8000000), 0)
  assert.equal(getRemainingForFreeShipping(9000000), 0)
  assert.equal(getRemainingForFreeShipping(Number.NaN), null)
})

test('muted customer status colors meet WCAG AA contrast on the storefront surface', () => {
  for (const color of Object.values(CUSTOMER_STATUS_COLORS)) {
    assert.ok(getContrastRatio(color, '#F7F7F5') >= 4.5, `${color} must have 4.5:1 contrast`)
  }
})
