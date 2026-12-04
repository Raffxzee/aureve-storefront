import { createHash } from 'node:crypto'

const defaultTimeoutMs = 10000

function shippingError(message, status, missingFields = []) {
  const error = new Error(message)
  error.status = status
  error.missingFields = missingFields
  return error
}

export function getMissingShippingConfigVariables(config, {
  includeShipmentContact = false,
  allowMissingApiKey = config?.allowMissingApiKey,
} = {}) {
  const required = [
    ['SHIPPING_API_KEY', 'apiKey'],
    ['SHIPPING_BASE_URL', 'baseUrl'],
    ['SHIPPING_ORIGIN_CITY', 'originCity'],
    ['SHIPPING_ORIGIN_DISTRICT', 'originDistrict'],
    ['SHIPPING_ORIGIN_POSTAL_CODE', 'originPostalCode'],
    ['SHIPPING_ORIGIN_ADDRESS', 'originAddress'],
  ]
  if (includeShipmentContact) {
    required.push(
      ['SHIPPING_ORIGIN_CONTACT_NAME', 'originContactName'],
      ['SHIPPING_ORIGIN_CONTACT_PHONE', 'originContactPhone'],
    )
  }
  return required.flatMap(([variable, property]) => {
    if (variable === 'SHIPPING_API_KEY' && allowMissingApiKey) return []
    const value = config?.[property]
    if (typeof value !== 'string' || !value.trim()) return [variable]
    if (variable !== 'SHIPPING_BASE_URL') return []
    try {
      const baseUrl = new URL(value)
      const allowedProtocols = config.allowInsecureHttp ? ['https:', 'http:'] : ['https:']
      return allowedProtocols.includes(baseUrl.protocol) ? [] : [variable]
    } catch {
      return [variable]
    }
  })
}

function calculateShipping(shippingMethod, subtotal) {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
    throw new Error('Order subtotal must be a non-negative integer.')
  }
  if (shippingMethod === 'express') return 400000
  return subtotal >= 8000000 ? 0 : 240000
}

export function getFallbackShippingRates(subtotal) {
  return [
    { id: 'standard', courier: 'Standard', service: 'Standard delivery', price: calculateShipping('standard', subtotal), carrierPrice: calculateShipping('standard', subtotal), etd: '3-5 business days' },
    { id: 'express', courier: 'Express', service: 'Express delivery', price: calculateShipping('express', subtotal), carrierPrice: calculateShipping('express', subtotal), etd: '1-2 business days' },
  ]
}

function assertShippingConfig(config) {
  const missingFields = getMissingShippingConfigVariables(config)
  if (missingFields.length) {
    throw shippingError('Pengiriman belum dikonfigurasi. Hubungi admin.', 503, missingFields)
  }
  return new URL(config.baseUrl).origin
}

async function requestBiteship(path, {
  method = 'POST',
  body,
  config,
  fetchImpl = fetch,
  purpose = 'rates',
} = {}) {
  const baseUrl = purpose === 'tracking' ? assertTrackingConfig(config) : assertShippingConfig(config)
  let response
  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(config.apiKey ? { Authorization: config.apiKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(config.timeoutMs || defaultTimeoutMs),
    })
  } catch (error) {
    const requestError = shippingError(
      purpose === 'tracking' ? 'Penyedia pengiriman gagal memeriksa status pelacakan.' : 'Tarif tidak bisa dimuat. Coba lagi.',
      502,
    )
    requestError.code = error.name === 'TimeoutError' || error.name === 'AbortError'
      ? 'SHIPPING_TIMEOUT'
      : 'SHIPPING_NETWORK_ERROR'
    throw requestError
  }

  let result
  try {
    result = await response.json()
  } catch {
    const error = shippingError('Penyedia pengiriman mengembalikan respons yang tidak valid.', 502)
    error.httpStatus = response.status
    throw error
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw shippingError('Penyedia pengiriman mengembalikan respons yang tidak valid.', 502)
  }
  return { response, result }
}

function assertTrackingConfig(config) {
  const missingFields = []
  if (typeof config?.apiKey !== 'string' || !config.apiKey.trim()) missingFields.push('SHIPPING_API_KEY')
  if (typeof config?.baseUrl !== 'string' || !config.baseUrl.trim()) {
    missingFields.push('SHIPPING_BASE_URL')
  } else {
    try {
      const baseUrl = new URL(config.baseUrl)
      const allowedProtocols = config.allowInsecureHttp ? ['https:', 'http:'] : ['https:']
      if (!allowedProtocols.includes(baseUrl.protocol)) missingFields.push('SHIPPING_BASE_URL')
    } catch {
      missingFields.push('SHIPPING_BASE_URL')
    }
  }
  if (missingFields.length) {
    throw shippingError('Pelacakan pengiriman belum dikonfigurasi. Hubungi admin.', 503, missingFields)
  }
  return new URL(config.baseUrl).origin
}

export function mapBiteshipTrackingStatus(status) {
  if (typeof status !== 'string') return 'unknown'
  const normalized = status.trim().replace(/[\s-]+/g, '_').toLowerCase()
  if (['picked', 'picked_up', 'pickedup'].includes(normalized)) return 'picked_up'
  if (['in_transit', 'intransit', 'dropping_off', 'droppingoff'].includes(normalized)) return 'in_transit'
  if (normalized === 'delivered') return 'delivered'
  if (normalized === 'returned') return 'returned'
  if (['cancelled', 'canceled'].includes(normalized)) return 'cancelled'
  return 'unknown'
}

const courierCodes = new Map([
  ['jne', 'jne'],
  ['jnt', 'jnt'],
  ['j&t', 'jnt'],
  ['sicepat', 'sicepat'],
  ['si cepat', 'sicepat'],
  ['anteraja', 'anteraja'],
  ['pos', 'pos'],
  ['pos indonesia', 'pos'],
  ['tiki', 'tiki'],
])

export function getCourierCode(value) {
  if (typeof value !== 'string') return ''
  const normalized = value.trim().toLowerCase()
  if (courierCodes.has(normalized)) return courierCodes.get(normalized)
  const rateCode = normalized.split(':', 1)[0]
  return courierCodes.get(rateCode) || ''
}

export function getShipmentStatusLabel(status) {
  const labels = {
    picked_up: 'Dijemput kurir',
    in_transit: 'Dalam perjalanan',
    delivered: 'Terkirim',
    returned: 'Dikembalikan',
    cancelled: 'Dibatalkan',
  }
  const normalized = mapBiteshipTrackingStatus(status)
  return labels[normalized] || 'Pembaruan pengiriman'
}

function sanitizeTrackingNote(note) {
  if (typeof note !== 'string') return ''
  if (/(?:recipient|penerima|nama|name|alamat|address|jalan|jl\.|telepon|phone|telp)\s*[:=]/i.test(note)) {
    return ''
  }
  return note
    .normalize('NFKC')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '')
    .replace(/(?:\+?62|0)\s?[\d\s().-]{8,}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
}

export function getTrackingEventKey(orderId, event) {
  const normalizedNote = sanitizeTrackingNote(event.note).toLowerCase()
  return createHash('sha256')
    .update([
      orderId,
      new Date(event.occurredAt).toISOString(),
      String(event.status).trim().toLowerCase(),
      normalizedNote,
    ].join('|'))
    .digest('hex')
}

export async function getShipmentTracking(waybill, courierCode, { config, fetchImpl } = {}) {
  if (typeof waybill !== 'string' || !waybill.trim()
    || typeof courierCode !== 'string' || !/^[a-z0-9_-]+$/i.test(courierCode)) {
    throw shippingError('Data pelacakan pengiriman tidak valid.', 400)
  }
  const endpoint = `/v1/trackings/${encodeURIComponent(waybill.trim())}/couriers/${encodeURIComponent(courierCode)}`
  let response
  let result
  try {
    ({ response, result } = await requestBiteship(
      endpoint,
      { config, fetchImpl, method: 'GET', purpose: 'tracking' },
    ))
  } catch (error) {
    error.endpoint = endpoint
    error.httpStatus = Number.isInteger(error.status) ? error.status : null
    throw error
  }
  if (!response.ok || result.success === false || typeof result.status !== 'string' || !Array.isArray(result.history)) {
    const error = shippingError('Penyedia pengiriman gagal memeriksa status pelacakan.', 502)
    error.endpoint = endpoint
    error.httpStatus = response.status
    throw error
  }
  const history = []
  for (const item of result.history) {
    const timestamp = typeof item?.updated_at === 'string' ? Date.parse(item.updated_at) : Number.NaN
    if (!item || typeof item.status !== 'string' || !Number.isFinite(timestamp)) {
      const error = shippingError('Penyedia pengiriman mengembalikan riwayat yang tidak valid.', 502)
      error.endpoint = endpoint
      error.httpStatus = response.status
      throw error
    }
    const status = mapBiteshipTrackingStatus(item.status)
    const note = sanitizeTrackingNote(item.note)
    history.push({
      occurredAt: new Date(timestamp).toISOString(),
      status,
      note: note || getShipmentStatusLabel(status),
    })
  }
  return {
    status: result.status,
    history: history.sort((first, second) => first.occurredAt.localeCompare(second.occurredAt)),
  }
}

export async function cancelBiteshipOrder(orderId, reason, { config, fetchImpl } = {}) {
  if (typeof orderId !== 'string' || !orderId.trim()) {
    throw shippingError('ID pesanan Biteship tidak tersedia untuk pembatalan.', 400)
  }
  const endpoint = `/v1/orders/${encodeURIComponent(orderId.trim())}/cancel`
  let response
  let result
  try {
    ({ response, result } = await requestBiteship(endpoint, {
      config,
      fetchImpl,
      body: {
        cancellation_reason_code: 'others',
        cancellation_reason: reason,
      },
      purpose: 'tracking',
    }))
  } catch {
    throw shippingError('Resi Biteship belum berhasil dibatalkan. Status pesanan di toko tidak berubah.', 502)
  }
  if (!response.ok || result.success !== true || result.status !== 'cancelled') {
    throw shippingError('Resi Biteship belum berhasil dibatalkan. Status pesanan di toko tidak berubah.', 502)
  }
  return { success: true }
}

export async function refreshShipmentTracking(database, order, {
  config,
  now = Date.now(),
  fetchImpl,
} = {}) {
  const orderId = Number(order?.id)
  const waybill = typeof order?.waybill === 'string' ? order.waybill : order?.trackingNumber
  const courierCode = getCourierCode(order?.courierCode || order?.shippingRateId || order?.shippingCarrier)
  const checkedAt = new Date(now).toISOString()
  if (!Number.isSafeInteger(orderId) || orderId < 1 || !waybill || !courierCode) {
    const error = shippingError('Nomor resi atau kode kurir belum tersedia.', 400)
    database.prepare('UPDATE orders SET shipping_last_checked_at = ?, shipping_error = ? WHERE id = ?')
      .run(checkedAt, error.message, orderId)
    return { success: false, error, inserted: 0 }
  }

  try {
    const tracking = await getShipmentTracking(waybill, courierCode, { config, fetchImpl })
    const insertEvent = database.prepare(`
      INSERT OR IGNORE INTO shipment_tracking_events
        (order_id, occurred_at, status, note, event_key)
      VALUES (?, ?, ?, ?, ?)
    `)
    const insertEvents = database.transaction((events) => events.reduce((count, event) => (
      count + insertEvent.run(
        orderId,
        event.occurredAt,
        event.status,
        event.note,
        getTrackingEventKey(orderId, event),
      ).changes
    ), 0))
    const inserted = insertEvents(tracking.history)
    const currentStatus = mapBiteshipTrackingStatus(tracking.status)
    const latestEvent = tracking.history.at(-1)
    const updateOrder = database.prepare(`
      UPDATE orders
      SET shipping_status = CASE WHEN ? = 'unknown' THEN shipping_status ELSE ? END,
        shipping_status_updated_at = CASE
          WHEN ? = 'unknown' THEN shipping_status_updated_at
          ELSE COALESCE(?, ?)
        END,
        shipping_last_checked_at = ?, shipping_error = NULL
      WHERE id = ?
    `)
    updateOrder.run(
      currentStatus,
      currentStatus,
      currentStatus,
      latestEvent?.occurredAt || checkedAt,
      checkedAt,
      checkedAt,
      orderId,
    )
    return { success: true, status: currentStatus, inserted, error: null }
  } catch (error) {
    database.prepare('UPDATE orders SET shipping_last_checked_at = ?, shipping_error = ? WHERE id = ?')
      .run(checkedAt, error.message, orderId)
    return { success: false, error, inserted: 0 }
  }
}

export async function refreshPendingShipmentStatuses(database, {
  config,
  now = Date.now(),
  intervalMinutes = 30,
  limit = 20,
  fetchImpl,
  onDelivered,
  onStatusChange,
  onError,
} = {}) {
  const oldestAllowedCheck = new Date(now - intervalMinutes * 60 * 1000).toISOString()
  const orders = database.prepare(`
    SELECT id, order_number AS orderNumber, tracking_number AS waybill,
      courier_code AS courierCode, shipping_rate_id AS shippingRateId,
      shipping_carrier AS shippingCarrier, shipping_status AS shippingStatus
    FROM orders
    WHERE tracking_number IS NOT NULL
      AND COALESCE(courier_code, shipping_carrier, shipping_rate_id, '') <> ''
      AND COALESCE(shipping_status, '') NOT IN ('delivered', 'returned', 'cancelled')
      AND (shipping_last_checked_at IS NULL OR shipping_last_checked_at <= ?)
    ORDER BY id
    LIMIT ?
  `).all(oldestAllowedCheck, Math.min(20, Math.max(1, limit)))
  let updated = 0

  for (const order of orders) {
    const result = await refreshShipmentTracking(database, order, { config, fetchImpl, now })
    if (!result.success) {
      if (onError) {
        try {
          await onError(order, result.error)
        } catch {
          console.error('Shipment tracking error could not be recorded.')
        }
      }
      continue
    }
    if (result.status !== 'unknown' && result.status !== order.shippingStatus) {
      updated += 1
      if (onStatusChange) {
        try {
          await onStatusChange(order, order.shippingStatus, result.status)
        } catch {
          console.error('Shipment status change could not be recorded.')
        }
      }
      if (result.status === 'delivered' && onDelivered) await onDelivered(order)
    }
  }
  return { checked: orders.length, updated }
}

function toBiteshipItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw shippingError('Data paket produk belum lengkap. Hubungi admin.', 503, ['productPackage'])
  }
  return items.map((item) => {
    const dimensions = [item.lengthCm, item.widthCm, item.heightCm]
    if (!Number.isSafeInteger(item.weightGrams) || item.weightGrams < 1
      || dimensions.some((dimension) => !Number.isSafeInteger(dimension) || dimension < 1)
      || !Number.isSafeInteger(item.quantity) || item.quantity < 1
      || !Number.isSafeInteger(item.value) || item.value < 1
      || typeof item.name !== 'string' || !item.name.trim()) {
      throw shippingError('Data paket produk belum lengkap. Hubungi admin.', 503, ['productPackage'])
    }
    return {
      name: item.name,
      description: item.description || item.name,
      category: 'fashion',
      value: item.value,
      length: item.lengthCm,
      width: item.widthCm,
      height: item.heightCm,
      weight: item.weightGrams,
      quantity: item.quantity,
    }
  })
}

function normalizeBiteshipRates(result) {
  if (!Array.isArray(result.pricing)) {
    throw shippingError('Penyedia pengiriman mengembalikan respons tarif yang tidak valid.', 502)
  }
  return result.pricing.map((rate) => {
    if (!rate || typeof rate !== 'object'
      || typeof rate.courier_code !== 'string' || !rate.courier_code
      || typeof rate.courier_service_code !== 'string' || !rate.courier_service_code
      || !Number.isSafeInteger(rate.price) || rate.price < 0
      || typeof rate.courier_name !== 'string'
      || typeof rate.courier_service_name !== 'string') {
      throw shippingError('Penyedia pengiriman mengembalikan respons tarif yang tidak valid.', 502)
    }
    return {
      id: `${rate.courier_code}:${rate.courier_service_code}`,
      courier: rate.courier_name,
      service: rate.courier_service_name,
      price: rate.price,
      etd: typeof rate.duration === 'string' ? rate.duration : '',
    }
  }).sort((first, second) => first.price - second.price || first.id.localeCompare(second.id))
}

export async function getShippingRates({ address, items, config, fetchImpl }) {
  const originPostalCode = Number(config.originPostalCode)
  const destinationPostalCode = Number(address?.postalCode)
  if (!Number.isInteger(destinationPostalCode) || destinationPostalCode < 10000 || destinationPostalCode > 99999) {
    throw shippingError('Kode pos tujuan harus terdiri dari 5 digit.', 400, ['postalCode'])
  }
  if (typeof config.couriers !== 'string' || !config.couriers.trim()) {
    throw shippingError('Kurir pengiriman belum dikonfigurasi. Hubungi admin.', 503, ['SHIPPING_COURIERS'])
  }
  // Biteship rates identify the configured store origin and checkout destination by postal code.
  const { response, result } = await requestBiteship('/v1/rates/couriers', {
    body: {
      origin_postal_code: originPostalCode,
      destination_postal_code: destinationPostalCode,
      couriers: config.couriers,
      items: toBiteshipItems(items),
    },
    config,
    fetchImpl,
  })
  if (!response.ok || result.success === false) {
    throw shippingError('Penyedia pengiriman gagal memuat tarif.', 502)
  }
  return normalizeBiteshipRates(result)
}

export async function createShipment(order, { config, fetchImpl }) {
  const missingFields = getMissingShippingConfigVariables(config, { includeShipmentContact: true })
  if (missingFields.length) {
    throw shippingError('Alamat asal pengiriman belum dikonfigurasi. Hubungi admin.', 503, missingFields)
  }
  const [courierCompany, courierType] = String(order.shippingRateId || '').split(':')
  if (!courierCompany || !courierType) {
    throw shippingError('Layanan pengiriman yang dipilih tidak valid.', 400, ['shippingRateId'])
  }

  const destination = order.address
  // Shipment requests combine configured store origin fields with the recipient's full checkout address.
  const { response, result } = await requestBiteship('/v1/orders', {
    body: {
      shipper_contact_name: config.originContactName,
      shipper_contact_phone: config.originContactPhone,
      ...(config.originContactEmail ? { shipper_contact_email: config.originContactEmail } : {}),
      origin_contact_name: config.originContactName,
      origin_contact_phone: config.originContactPhone,
      origin_address: [config.originAddress, config.originDistrict, config.originCity].join(', '),
      origin_postal_code: Number(config.originPostalCode),
      destination_contact_name: destination.name,
      destination_contact_phone: destination.phone,
      destination_contact_email: destination.email,
      destination_address: `${destination.address}, ${destination.district}, ${destination.city}, ${destination.province}`,
      destination_postal_code: Number(destination.postalCode),
      courier_company: courierCompany,
      courier_type: courierType,
      delivery_type: 'now',
      reference_id: order.orderNumber,
      items: toBiteshipItems(order.items),
    },
    config,
    fetchImpl,
  })

  if ((!response.ok || result.success === false) && result.code === 40002060
    && typeof result.details?.waybill_id === 'string' && result.details.waybill_id) {
    return {
      carrier: courierCompany,
      courierCode: courierCompany,
      trackingNumber: result.details.waybill_id,
      trackingUrl: 'https://track.biteship.com/',
      trackingId: null,
    }
  }
  const courier = result.courier
  if (!response.ok || result.success !== true || !courier || typeof courier.waybill_id !== 'string' || !courier.waybill_id) {
    throw shippingError('Penyedia pengiriman gagal membuat pesanan.', 502)
  }
  const trackingUrl = courier.link || result.link || 'https://track.biteship.com/'
  let parsedTrackingUrl
  try {
    parsedTrackingUrl = new URL(trackingUrl)
  } catch {
    throw shippingError('Penyedia pengiriman mengembalikan data pelacakan yang tidak valid.', 502)
  }
  if (parsedTrackingUrl.protocol !== 'https:') {
    throw shippingError('Penyedia pengiriman mengembalikan data pelacakan yang tidak valid.', 502)
  }
  return {
    carrier: typeof courier.company === 'string' ? courier.company : courierCompany,
    courierCode: courierCompany,
    trackingNumber: courier.waybill_id,
    trackingUrl: parsedTrackingUrl.toString(),
    trackingId: typeof courier.tracking_id === 'string' && courier.tracking_id ? courier.tracking_id : null,
  }
}
