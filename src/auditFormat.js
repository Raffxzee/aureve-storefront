const auditActions = {
  status_changed: { label: 'Status pesanan diubah', tone: 'neutral', icon: 'RefreshCw' },
  shipment_created: { label: 'Resi dibuat otomatis', tone: 'success', icon: 'PackageCheck' },
  shipment_creation_failed: { label: 'Gagal membuat resi', tone: 'danger', icon: 'AlertTriangle' },
  shipment_email_sent: { label: 'Email resi terkirim', tone: 'success', icon: 'Mail' },
  shipment_email_failed: { label: 'Email resi gagal dikirim', tone: 'danger', icon: 'MailWarning' },
  delivery_email_sent: { label: 'Email pesanan sampai terkirim', tone: 'success', icon: 'Mail' },
  delivery_email_failed: { label: 'Email pesanan sampai gagal dikirim', tone: 'danger', icon: 'MailWarning' },
  shipping_status_changed: { label: 'Status pengiriman diperbarui', tone: 'neutral', icon: 'Truck' },
  shipping_tracking_refreshed: { label: 'Riwayat pengiriman diperbarui', tone: 'neutral', icon: 'Truck' },
  shipping_tracking_failed: { label: 'Gagal memeriksa status pengiriman', tone: 'danger', icon: 'AlertTriangle' },
  shipment_tracking_updated: { label: 'Nomor resi diubah manual', tone: 'warning', icon: 'Truck' },
  stock_adjusted: { label: 'Stok disesuaikan', tone: 'neutral', icon: 'Boxes' },
  payment_status_changed: { label: 'Status pembayaran diperbarui', tone: 'neutral', icon: 'RefreshCw' },
  payment_initialization_failed: { label: 'Gagal memulai pembayaran', tone: 'danger', icon: 'AlertTriangle' },
  expired: { label: 'Reservasi pesanan kedaluwarsa', tone: 'warning', icon: 'Clock3' },
  uploaded: { label: 'Gambar diunggah', tone: 'neutral', icon: 'Image' },
  created: { label: 'Item dibuat', tone: 'success', icon: 'FilePlus2' },
  updated: { label: 'Informasi diperbarui', tone: 'neutral', icon: 'Settings2' },
  activated: { label: 'Produk diaktifkan', tone: 'success', icon: 'PackageCheck' },
  deactivated: { label: 'Produk disembunyikan', tone: 'warning', icon: 'PackageX' },
  deleted: { label: 'Item dihapus', tone: 'danger', icon: 'Trash2' },
  cancelled: { label: 'Pesanan dibatalkan', tone: 'warning', icon: 'CircleX' },
  order_cancelled_paid: { label: 'Pesanan lunas dibatalkan', tone: 'warning', icon: 'CircleX' },
}

const orderStatuses = {
  processing: 'Diproses',
  packed: 'Dikemas',
  shipped: 'Dikirim',
  delivered: 'Selesai',
  cancelled: 'Dibatalkan',
  pending: 'Menunggu pembayaran',
  sandbox_pending: 'Menunggu pembayaran',
  paid: 'Dibayar',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
}

const shippingStatuses = {
  picked_up: 'Dijemput kurir',
  in_transit: 'Dalam perjalanan',
  delivered: 'Terkirim',
  returned: 'Dikembalikan',
  cancelled: 'Dibatalkan',
}

const failureSummaries = {
  not_configured: 'Pengiriman belum dikonfigurasi',
  recipient_missing: 'Alamat email penerima tidak tersedia',
  delivery_failed: 'Layanan email tidak dapat mengirim',
  provider_error: 'Penyedia pengiriman mengalami kendala',
}

const getDetails = (log) => (
  log?.details && typeof log.details === 'object' && !Array.isArray(log.details)
    ? log.details
    : {}
)

const asText = (value) => typeof value === 'string' || typeof value === 'number'
  ? String(value).trim()
  : ''

const parseAuditDate = (value) => {
  if (value == null || value === '') return new Date(Number.NaN)
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)) {
    return new Date(`${value.replace(' ', 'T')}Z`)
  }
  return new Date(value)
}

const auditTimestamp = (value) => {
  const timestamp = parseAuditDate(value).getTime()
  return Number.isFinite(timestamp) ? timestamp : 0
}

export function formatAuditAction(action) {
  const normalizedAction = asText(action)
  if (Object.hasOwn(auditActions, normalizedAction)) return { ...auditActions[normalizedAction] }

  const label = normalizedAction.replaceAll('_', ' ').toLowerCase() || 'aktivitas lainnya'
  return { label, tone: 'neutral', icon: 'CircleHelp' }
}

export function formatAuditStatus(value, context = 'order') {
  const status = asText(value)
  if (!status) return ''
  const statuses = context === 'shipping' ? shippingStatuses : orderStatuses
  return Object.hasOwn(statuses, status)
    ? statuses[status]
    : `${status.charAt(0).toUpperCase()}${status.slice(1)}`
}

function formatFailureReason(details) {
  const reason = asText(details.reason).toLowerCase()
  if (Object.hasOwn(failureSummaries, reason)) return failureSummaries[reason]

  const error = asText(details.error).toLowerCase()
  if (error.includes('config') || error.includes('not configured')) return failureSummaries.not_configured
  return failureSummaries.provider_error
}

function formatTrackingSummary(details) {
  const carrier = asText(details.carrier)
  const trackingNumber = asText(details.trackingNumber)
  return [carrier, trackingNumber ? `resi ${trackingNumber}` : ''].filter(Boolean).join(' · ')
}

export function formatAuditSummary(log) {
  const details = getDetails(log)
  if (Object.keys(details).length === 0) return ''

  if (log?.action === 'status_changed' && details.from != null && details.to != null) {
    return `${formatAuditStatus(details.from)} → ${formatAuditStatus(details.to)}`
  }
  if (log?.action === 'shipping_status_changed' && details.to != null) {
    const previous = details.from == null ? '' : formatAuditStatus(details.from, 'shipping')
    return previous
      ? `${previous} → ${formatAuditStatus(details.to, 'shipping')}`
      : formatAuditStatus(details.to, 'shipping')
  }
  if (log?.action === 'payment_status_changed' && details.to != null) {
    const previous = details.from == null ? '' : formatAuditStatus(details.from, 'payment')
    return previous
      ? `${previous} → ${formatAuditStatus(details.to, 'payment')}`
      : formatAuditStatus(details.to, 'payment')
  }
  if (['shipment_created', 'shipment_tracking_updated'].includes(log?.action)) {
    return formatTrackingSummary(details)
  }
  if (log?.action === 'stock_adjusted') {
    const from = details.from
    const to = details.to
    if (from && to && typeof from === 'object' && typeof to === 'object') {
      const changedSize = Object.keys(to).find((size) => from[size] !== to[size])
      if (changedSize) return `Ukuran ${changedSize}: ${from[changedSize]} → ${to[changedSize]}`
    }
    return ''
  }
  if (['shipment_creation_failed', 'shipping_tracking_failed'].includes(log?.action)) {
    return formatFailureReason(details)
  }
  if (['shipment_email_failed', 'delivery_email_failed'].includes(log?.action)) {
    return formatFailureReason(details)
  }
  if (log?.action === 'expired') return 'Masa reservasi stok berakhir'
  if (log?.action === 'cancelled') return 'Dibatalkan oleh admin'
  if (log?.action === 'order_cancelled_paid') return asText(details.reason)
  if (log?.action === 'payment_initialization_failed') return 'Pembayaran tidak dapat dimulai'
  if (Array.isArray(details.fields) && details.fields.length > 0) {
    return `${details.fields.length} bidang diperbarui`
  }
  if (typeof details.count === 'number') return `${details.count} gambar diunggah`
  if (details.name || details.title) return asText(details.name || details.title)
  return ''
}

export function formatAuditActor(log) {
  const actor = asText(log?.actorEmail || log?.actor)
  if (!actor) return 'Tidak diketahui'
  if (actor.toLowerCase() === 'system') return 'Sistem'
  return `Admin · ${actor}`
}

export function formatAuditTime(value) {
  const timestamp = parseAuditDate(value)
  if (!Number.isFinite(timestamp.getTime())) return '-'

  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(timestamp)
  const part = (type) => parts.find((item) => item.type === type)?.value || ''
  const month = part('month').replace(/\.$/, '')
  return `${part('day')} ${month} ${part('year')}, ${part('hour')}.${part('minute')} WIB`
}

export function getAuditDateKey(value) {
  const timestamp = parseAuditDate(value)
  if (!Number.isFinite(timestamp.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(timestamp)
  const part = (type) => parts.find((item) => item.type === type)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function groupAuditLogsByOrder(logs) {
  const groups = new Map()
  const orderedLogs = Array.isArray(logs)
    ? [...logs].sort((left, right) => auditTimestamp(right?.createdAt) - auditTimestamp(left?.createdAt)
      || Number(right?.id || 0) - Number(left?.id || 0))
    : []

  for (const log of orderedLogs) {
    const details = getDetails(log)
    const orderNumber = asText(details.orderNumber)
    const orderId = log?.entityType === 'order'
      ? asText(log.entityId || details.orderId)
      : asText(details.orderId)
    const key = orderNumber ? `order:${orderNumber}` : orderId ? `order-id:${orderId}` : 'general'
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        orderId: orderId || null,
        orderNumber: orderNumber || null,
        customerName: asText(details.customerName) || null,
        logs: [],
        latestAt: log?.createdAt || null,
      })
    }
    const group = groups.get(key)
    if (!group.orderId && orderId) group.orderId = orderId
    if (!group.orderNumber && orderNumber) group.orderNumber = orderNumber
    if (!group.customerName && details.customerName) group.customerName = asText(details.customerName)
    group.logs.push(log)
  }

  return [...groups.values()]
    .map((group) => {
      group.logs.sort((left, right) => auditTimestamp(left?.createdAt) - auditTimestamp(right?.createdAt)
        || Number(left?.id || 0) - Number(right?.id || 0))
      group.latestAt = group.logs[group.logs.length - 1]?.createdAt || null
      group.hasDanger = group.logs.some((log) => formatAuditAction(log?.action).tone === 'danger')
      return group
    })
    .sort((left, right) => auditTimestamp(right.latestAt) - auditTimestamp(left.latestAt))
}
