const trackingLabels = {
  picked_up: 'Dijemput kurir',
  picked: 'Dijemput kurir',
  in_transit: 'Dalam perjalanan',
  intransit: 'Dalam perjalanan',
  dropping_off: 'Dalam perjalanan',
  droppingoff: 'Dalam perjalanan',
  delivered: 'Terkirim',
  returned: 'Dikembalikan',
  cancelled: 'Dibatalkan',
  canceled: 'Dibatalkan',
}

export function formatTrackingStatus(value) {
  if (typeof value !== 'string') return 'Pembaruan pengiriman'
  const normalized = value.trim().replace(/[\s-]+/g, '_').toLowerCase()
  return trackingLabels[normalized] || 'Pembaruan pengiriman'
}

export function formatTrackingTime(value) {
  if (value == null || value === '') return '-'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '-'
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date).replace('.', ':')
}

export function formatTrackingEstimate(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  const estimate = value.trim()
  const range = estimate.match(/^(\d+)\s*[-–]\s*(\d+)\s*(business\s*)?days?$/i)
  if (range) {
    return `${range[1]} sampai ${range[2]} hari${range[3] ? ' kerja' : ''}`
  }
  const single = estimate.match(/^(\d+)\s*(business\s*)?days?$/i)
  if (single) return `${single[1]} hari${single[2] ? ' kerja' : ''}`
  return estimate
}
