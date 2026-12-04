export const CUSTOMER_STATUS_COLORS = Object.freeze({
  active: '#171715',
  completed: '#686864',
  upcoming: '#686864',
  success: '#596B3D',
  warning: '#79612C',
  danger: '#8A4038',
})

const shipmentSteps = [
  { id: 'processing', label: 'Diproses' },
  { id: 'packed', label: 'Dikemas' },
  { id: 'picked_up', label: 'Dijemput kurir' },
  { id: 'in_transit', label: 'Dikirim' },
  { id: 'delivered', label: 'Selesai' },
]

const cancelledSteps = [{ id: 'cancelled', label: 'Dibatalkan', state: 'active' }]
const returnedSteps = [{ id: 'returned', label: 'Paket dikembalikan', state: 'active' }]

function createJourney(activeIndex) {
  return shipmentSteps.map((step, index) => ({
    ...step,
    state: index < activeIndex ? 'completed' : index === activeIndex ? 'active' : 'upcoming',
  }))
}

export function getCustomerStatusSteps(order = {}) {
  const paymentStatus = order?.paymentStatus
  const fulfillmentStatus = order?.fulfillmentStatus
  const shippingStatus = order?.shippingStatus

  if (
    fulfillmentStatus === 'cancelled'
    || shippingStatus === 'cancelled'
    || paymentStatus === 'cancelled'
  ) {
    return {
      currentStepId: 'cancelled',
      message: order?.refundStatus === 'pending_manual'
        ? 'Pesanan dibatalkan. Pengembalian dana sedang diproses.'
        : 'Pesanan ini dibatalkan.',
      status: 'cancelled',
      steps: cancelledSteps.map((step) => ({ ...step })),
    }
  }

  if (shippingStatus === 'returned') {
    return {
      currentStepId: 'returned',
      message: 'Paket dikembalikan kepada pengirim. Hubungi kami jika perlu bantuan.',
      status: 'returned',
      steps: returnedSteps.map((step) => ({ ...step })),
    }
  }

  if (['failed', 'expired'].includes(paymentStatus)) {
    return {
      currentStepId: null,
      message: 'Pembayaran belum berhasil diselesaikan.',
      status: 'payment_failed',
      steps: [],
    }
  }

  const knownFulfillmentStatuses = ['', 'processing', 'packed', 'shipped', 'delivered']
  const knownShippingStatuses = ['', 'picked_up', 'in_transit', 'dropping_off', 'delivered']
  if (
    (fulfillmentStatus && !knownFulfillmentStatuses.includes(fulfillmentStatus))
    || (shippingStatus && !knownShippingStatuses.includes(shippingStatus))
  ) {
    return {
      currentStepId: null,
      message: 'Status pengiriman sedang diperbarui. Silakan periksa kembali nanti.',
      status: 'unknown',
      steps: [],
    }
  }

  let activeIndex = -1
  if (shippingStatus === 'delivered' || fulfillmentStatus === 'delivered') {
    activeIndex = 4
  } else if (['in_transit', 'dropping_off'].includes(shippingStatus) || fulfillmentStatus === 'shipped') {
    activeIndex = 3
  } else if (shippingStatus === 'picked_up') {
    activeIndex = 2
  } else if (fulfillmentStatus === 'packed') {
    activeIndex = 1
  } else if (fulfillmentStatus === 'processing' || paymentStatus === 'paid') {
    activeIndex = 0
  }

  if (activeIndex < 0) {
    return {
      currentStepId: null,
      message: 'Status pesanan belum tersedia. Silakan periksa kembali nanti.',
      status: 'unknown',
      steps: [],
    }
  }

  return {
    currentStepId: shipmentSteps[activeIndex].id,
    message: '',
    status: activeIndex === shipmentSteps.length - 1 ? 'delivered' : 'in_progress',
    steps: createJourney(activeIndex),
  }
}

export function formatCustomerPaymentStatus(status) {
  const labels = {
    pending: 'Menunggu pembayaran',
    sandbox_pending: 'Menunggu pembayaran',
    paid: 'Dibayar',
    failed: 'Pembayaran gagal',
    expired: 'Kedaluwarsa',
    cancelled: 'Dibatalkan',
  }
  return Object.hasOwn(labels, status)
    ? labels[status]
    : 'Status pembayaran sedang diperbarui.'
}

const missingFieldLabels = {
  contactName: 'nama lengkap',
  contactEmail: 'email',
  contactPhone: 'nomor telepon',
  address: 'alamat jalan',
  district: 'kecamatan',
  city: 'kota',
  province: 'provinsi',
  postalCode: 'kode pos',
  country: 'negara',
}

export function mapCheckoutError(response) {
  const details = response?.data ?? response?.body ?? response ?? {}
  const status = Number(response?.status ?? response?.statusCode ?? details?.status)

  if (status === 429) return 'Terlalu banyak permintaan. Coba lagi beberapa saat lagi.'
  if (status === 502 || status === 503) {
    return 'Pengiriman sedang tidak tersedia. Coba lagi nanti atau hubungi kami.'
  }

  if (Array.isArray(details?.missingFields) && details.missingFields.length > 0) {
    const labels = [...new Set(details.missingFields.map((field) => missingFieldLabels[field] || 'alamat pengiriman'))]
    const missing = labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(', ')} dan ${labels[labels.length - 1]}`
    return `Lengkapi ${missing}.`
  }

  const message = String(details?.error || response?.message || '').trim().toLowerCase()
  if (message === 'complete all contact and delivery details.') {
    return 'Periksa kembali nama, kontak, dan alamat pengiriman.'
  }
  if (status === 409) {
    return 'Stok baru saja berubah. Periksa kembali ukuran dan jumlah di bag Anda.'
  }
  if (status === 400) return 'Periksa kembali informasi pesanan Anda.'
  return 'Pesanan belum dapat diproses. Coba lagi beberapa saat lagi.'
}

export function getRemainingForFreeShipping(subtotal, threshold = 8000000) {
  if (!Number.isFinite(subtotal) || !Number.isFinite(threshold)) return null
  return Math.max(0, threshold - subtotal)
}

export function formatCustomerStatusTime(value) {
  if (value == null || value === '') return '-'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '-'
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function getLinearChannel(value) {
  const channel = value / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

export function getContrastRatio(foreground, background) {
  const parseColor = (color) => {
    if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) {
      throw new TypeError('Colors must be six-digit hexadecimal values.')
    }
    return [1, 3, 5].map((index) => getLinearChannel(Number.parseInt(color.slice(index, index + 2), 16)))
      .reduce((luminance, channel, index) => luminance + channel * [0.2126, 0.7152, 0.0722][index], 0)
  }
  const firstLuminance = parseColor(foreground)
  const secondLuminance = parseColor(background)
  const lighter = Math.max(firstLuminance, secondLuminance)
  const darker = Math.min(firstLuminance, secondLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}
