import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'framer-motion'
import {
  checkoutShippingFieldMessages,
  getCheckoutShippingValidationErrors,
  getShippingFieldLabel,
} from './shippingErrors.js'
import {
  CUSTOMER_STATUS_COLORS,
  formatCustomerPaymentStatus,
  formatCustomerStatusTime,
  getCustomerStatusSteps,
  getRemainingForFreeShipping,
  mapCheckoutError,
} from './customerStatus.js'
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CircleX,
  Clock3,
  FilePlus2,
  Heart,
  Image,
  Mail,
  MailWarning,
  Menu,
  Minus,
  PackageCheck,
  PackageX,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Truck,
  User,
  X,
} from 'lucide-react'
import {
  formatAuditAction,
  formatAuditActor,
  getAuditDateKey,
  formatAuditStatus,
  formatAuditSummary,
  formatAuditTime,
  groupAuditLogsByOrder,
} from './auditFormat.js'
import {
  formatTrackingEstimate,
  formatTrackingStatus,
  formatTrackingTime,
} from './trackingFormat.js'
import { readStoredBag, reconcileStoredBag, writeStoredBag } from './bagStorage.js'

const SHOW_WISHLIST = true
const FREE_SHIPPING_THRESHOLD = 8000000
const GUEST_ORDER_CONTACT_KEY = 'aureve_guest_order_contact'
const ORDER_CONFIRMATION_KEY = 'aureve_order_confirmation'
const DEFAULT_PAGE_TITLE = 'AUREVÉ | Luxury Fashion'
const DEFAULT_PAGE_DESCRIPTION = 'AUREVÉ menghadirkan busana pilihan dengan siluet abadi, material berkarakter, dan perhatian pada setiap detail.'
const DEFAULT_SHARE_IMAGE = 'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=1200&q=80'

function readGuestOrderContact() {
  const storedValue = window.sessionStorage.getItem(GUEST_ORDER_CONTACT_KEY)
  if (!storedValue) return null
  try {
    const contact = JSON.parse(storedValue)
    if (typeof contact?.email !== 'string' || typeof contact?.name !== 'string') return null
    return { email: contact.email, name: contact.name }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    window.sessionStorage.removeItem(GUEST_ORDER_CONTACT_KEY)
    return null
  }
}

function readOrderConfirmation() {
  const storedValue = window.sessionStorage.getItem(ORDER_CONFIRMATION_KEY)
  if (!storedValue) return null
  try {
    const confirmation = JSON.parse(storedValue)
    if (
      typeof confirmation?.orderNumber !== 'string'
      || !Array.isArray(confirmation?.items)
      || !Number.isFinite(confirmation?.total)
    ) return null
    return confirmation
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    window.sessionStorage.removeItem(ORDER_CONFIRMATION_KEY)
    return null
  }
}

const navItems = ['New In', 'Women', 'Men', 'Accessories', 'Journal']
const initialContactDetails = {
  email: 'clientcare@aureve.example',
  whatsapp: '+62 000 0000 0000',
  instagram: 'https://www.instagram.com/aureve.example/',
  phone: '+62 000 0000 0000',
}
const sizeOptions = ['XS', 'S', 'M', 'L', 'XL']
const getAvailabilityLimit = (availability) => (
  availability === 'available' ? Number.POSITIVE_INFINITY : availability === 'low' ? 2 : 0
)
const initialArticles = [
  { id: 'seed-wool', category: 'Materials', title: 'The quiet character of wool', image: 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?auto=format&fit=crop&w=900&q=80', alt: 'Textured wool garments', excerpt: 'A closer look at the natural texture and lasting character of wool.', body: 'The best materials reveal themselves slowly. Wool holds warmth without weight, texture without noise, and a shape that softens with time. We select fibres for how they feel in the hand and how they become part of a daily wardrobe.' },
  { id: 'seed-between', category: 'Perspective', title: 'Dressing for the in-between', image: 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=80', alt: 'Contemporary fashion styling', excerpt: 'Thoughtful layers for the days that never fit one forecast.', body: 'An open collar, a light knit, a coat with room to move. Dressing for changing weather is an exercise in balance: pieces that can be added or left behind without losing their point of view.' },
  { id: 'seed-atelier', category: 'Atelier', title: 'A closer look at the details', image: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?auto=format&fit=crop&w=900&q=80', alt: 'Thoughtfully styled clothing', excerpt: 'Small decisions in cut, finish and construction shape a garment.', body: 'A considered garment is built through many quiet decisions. We look closely at the line of a shoulder, the weight of a button and the way a seam sits against the body. These details are meant to be lived with, not simply noticed.' },
  { id: 'seed-edit', category: 'The edit', title: 'Pieces to return to', image: 'https://images.unsplash.com/photo-1496747611176-843222e1e57c?auto=format&fit=crop&w=900&q=80', alt: 'A timeless fashion look', excerpt: 'A small wardrobe of pieces that earns its place over time.', body: 'The pieces we return to most are often the simplest: a clean shirt, a reliable coat, trousers with the right ease. Choosing fewer, better things lets personal style become clearer with every wear.' },
]

const formatPrice = (price, currency = 'IDR') =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(price)

function getResponsiveImageSrcSet(src) {
  try {
    const url = new URL(src, window.location.origin)
    if (url.hostname !== 'images.unsplash.com') return `${src} 1x`

    const sourceWidth = Number(url.searchParams.get('w'))
    if (!Number.isSafeInteger(sourceWidth) || sourceWidth < 1) return `${src} 1x`
    const widths = [...new Set([390, 780, sourceWidth].filter((width) => width <= sourceWidth))].sort((a, b) => a - b)
    return widths.map((width) => {
      const candidate = new URL(url)
      candidate.searchParams.set('w', String(width))
      return `${candidate.toString()} ${width}w`
    }).join(', ')
  } catch {
    return `${src} 1x`
  }
}

function ResponsiveImage({
  src,
  alt,
  className,
  sizes = '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw',
  width = 900,
  height = 1200,
  loading = 'lazy',
  ...imageProps
}) {
  const imageSrc = src || '/placeholder.png'
  return (
    <img
      src={imageSrc}
      srcSet={getResponsiveImageSrcSet(imageSrc)}
      sizes={sizes}
      width={width}
      height={height}
      loading={loading}
      decoding="async"
      alt={alt}
      className={className}
      {...imageProps}
    />
  )
}

const productReadinessLabels = {
  name: 'Nama produk',
  price: 'Harga',
  category: 'Kategori',
  description: 'Deskripsi',
  weight_grams: 'Berat paket',
  length_cm: 'Panjang paket',
  width_cm: 'Lebar paket',
  height_cm: 'Tinggi paket',
  stock: 'Stok minimal satu ukuran',
}

const getAdminOrderCategory = (order) => {
  if (['cancelled', 'expired', 'failed'].includes(order.paymentStatus) || order.fulfillmentStatus === 'cancelled') {
    return 'cancelled'
  }
  if (['pending', 'sandbox_pending'].includes(order.paymentStatus)) return 'unpaid'
  if (order.shippingStatus === 'delivered' || order.fulfillmentStatus === 'delivered') return 'delivered'
  if (['picked_up', 'in_transit'].includes(order.shippingStatus) || order.fulfillmentStatus === 'shipped') {
    return 'in_transit'
  }
  if (order.paymentStatus === 'paid') return 'to_ship'
  return 'unpaid'
}

async function requestJSON(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  })
  const contentType = response.headers.get('content-type')
  if (!contentType || !contentType.includes('application/json')) {
    throw new Error('Server returned an invalid response.')
  }
  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.error || 'The request could not be completed.')
    error.status = response.status
    error.data = result
    throw error
  }
  return result
}

function ZoomableImage({ src, alt, containerClassName }) {
  const [zoomPos, setZoomPos] = useState({ x: 50, y: 50 })
  const [isHovered, setIsHovered] = useState(false)

  const handleMouseMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * 100
    const y = ((event.clientY - rect.top) / rect.height) * 100
    setZoomPos({
      x: Math.min(100, Math.max(0, x)),
      y: Math.min(100, Math.max(0, y)),
    })
  }

  return (
    <div
      className={`relative overflow-hidden cursor-crosshair ${containerClassName}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onMouseMove={handleMouseMove}
    >
      <ResponsiveImage
        src={src}
        alt={alt}
        sizes="(max-width: 1024px) 100vw, 60vw"
        width={1200}
        height={1600}
        loading="eager"
        fetchPriority="high"
        style={{ transformOrigin: `${zoomPos.x}% ${zoomPos.y}%`, transform: isHovered ? 'scale(2.2)' : 'scale(1)' }}
        className="h-full w-full object-cover transition-transform duration-200 ease-out"
      />
    </div>
  )
}

const auditCategories = [
  { id: 'all', label: 'Semua' },
  { id: 'orders', label: 'Pesanan' },
  { id: 'shipping', label: 'Pengiriman' },
  { id: 'stock', label: 'Stok' },
  { id: 'products', label: 'Produk' },
  { id: 'content', label: 'Konten' },
  { id: 'settings', label: 'Pengaturan' },
]

const shippingAuditActions = new Set([
  'shipment_created',
  'shipment_creation_failed',
  'shipment_email_sent',
  'shipment_email_failed',
  'delivery_email_sent',
  'delivery_email_failed',
  'shipping_status_changed',
  'shipping_tracking_refreshed',
  'shipping_tracking_failed',
  'shipment_tracking_updated',
])

const failedEmailActions = new Set(['shipment_email_failed', 'delivery_email_failed'])

const auditIcons = {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  CircleHelp,
  CircleX,
  Clock3,
  FilePlus2,
  Image,
  Mail,
  MailWarning,
  PackageCheck,
  PackageX,
  RefreshCw,
  Settings2,
  Trash2,
  Truck,
}

const auditToneClasses = {
  success: 'border-[#596B42]/35 text-[#596B42]',
  warning: 'border-[#8A6A32]/35 text-[#8A6A32]',
  danger: 'border-[#8A4038]/35 text-[#8A4038]',
  neutral: 'border-[#D8D8D4] text-[#686864]',
}

function getAuditCategory(log) {
  if (log.entityType === 'order') {
    return shippingAuditActions.has(log.action) ? 'shipping' : 'orders'
  }
  if (log.action === 'stock_adjusted') return 'stock'
  if (log.entityType === 'product') return 'products'
  if (['article', 'images'].includes(log.entityType)) return 'content'
  if (log.entityType === 'site_settings') return 'settings'
  return ''
}

function AuditHistory({ orders, onViewOrder }) {
  const reduceMotion = useReducedMotion()
  const today = getAuditDateKey(Date.now())
  const [auditLogs, setAuditLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [nextCursor, setNextCursor] = useState(null)
  const [hasMore, setHasMore] = useState(false)
  const [supplementalHistoryTruncated, setSupplementalHistoryTruncated] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [quickFilter, setQuickFilter] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [expandedOverrides, setExpandedOverrides] = useState({})
  const auditRequestIdRef = useRef(0)

  const loadAuditLogs = useCallback(async (before = null, append = false) => {
    const requestId = auditRequestIdRef.current + 1
    auditRequestIdRef.current = requestId
    setLoading(true)
    setError('')
    if (!append) {
      setNextCursor(null)
      setHasMore(false)
      setSupplementalHistoryTruncated(false)
    }
    try {
      const params = new URLSearchParams({ limit: '30' })
      if (before !== null) params.set('before', String(before))
      const result = await requestJSON(`/api/admin/audit-logs?${params}`)
      const { logs } = result
      if (!Array.isArray(logs)) throw new Error('Server returned an invalid activity response.')
      if (logs.some((log) => !Number.isSafeInteger(Number(log?.id)) || Number(log.id) < 1)) {
        throw new Error('Server returned an invalid activity log.')
      }
      const responseHasMore = Boolean(result.hasMore)
      const responseCursor = result.nextCursor == null ? null : Number(result.nextCursor)
      if (responseHasMore && (!Number.isSafeInteger(responseCursor) || responseCursor < 1)) {
        throw new Error('Server returned an invalid activity cursor.')
      }
      if (requestId !== auditRequestIdRef.current) return false
      setAuditLogs((current) => {
        const mergedLogs = append ? [...current, ...logs] : logs
        const logsById = new Map()
        mergedLogs.forEach((log) => logsById.set(String(log.id), log))
        return [...logsById.values()]
      })
      setNextCursor(responseCursor)
      setHasMore(responseHasMore)
      setSupplementalHistoryTruncated((current) => (
        append ? current || Boolean(result.supplementalTruncated) : Boolean(result.supplementalTruncated)
      ))
      return true
    } catch (requestError) {
      if (requestId === auditRequestIdRef.current) setError(requestError.message)
      return false
    } finally {
      if (requestId === auditRequestIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAuditLogs()
  }, [loadAuditLogs, categoryFilter, query, dateFrom, dateTo, issuesOnly, quickFilter])

  const allGroups = groupAuditLogsByOrder(auditLogs)
  const filteredGroups = allGroups.flatMap((group) => {
    const matchingOrder = orders.find((item) => (
      String(item.id) === String(group.orderId) || item.orderNumber === group.orderNumber
    ))
    const categoryLogs = group.logs.filter((log) => (
      categoryFilter === 'all' || getAuditCategory(log) === categoryFilter
    ))
    const dateLogs = categoryLogs.filter((log) => {
      const day = getAuditDateKey(log.createdAt)
      return (!dateFrom || day >= dateFrom) && (!dateTo || day <= dateTo)
    })
    const quickLogs = dateLogs.filter((log) => {
      if (quickFilter === 'ordersToday') return getAuditCategory(log) === 'orders' && getAuditDateKey(log.createdAt) === today
      if (quickFilter === 'shipmentsToday') return log.action === 'shipment_created' && getAuditDateKey(log.createdAt) === today
      if (quickFilter === 'emailFailures') return failedEmailActions.has(log.action)
      return true
    })
    if (!quickLogs.length) return []
    if ((issuesOnly || quickFilter === 'issues') && !group.hasDanger) return []

    const searchText = [
      group.orderNumber,
      group.customerName,
      matchingOrder?.orderNumber,
      matchingOrder?.customerName,
      ...group.logs.flatMap((log) => [
        log.details?.orderNumber,
        log.details?.customerName,
        log.details?.trackingNumber,
        log.details?.waybillId,
      ]),
    ].filter(Boolean).join(' ').toLowerCase()
    if (query.trim() && !searchText.includes(query.trim().toLowerCase())) return []

    return [{ ...group, logs: quickFilter === 'issues' || issuesOnly ? group.logs : quickLogs }]
  })

  const todayOrderKeys = new Set(auditLogs
    .filter((log) => log.entityType === 'order' && getAuditDateKey(log.createdAt) === today)
    .map((log) => log.details?.orderNumber || log.entityId)
    .filter(Boolean))
  const todayShipmentKeys = new Set(auditLogs
    .filter((log) => log.action === 'shipment_created' && getAuditDateKey(log.createdAt) === today)
    .map((log) => log.details?.orderNumber || log.entityId)
    .filter(Boolean))
  const attentionCount = auditLogs.filter((log) => formatAuditAction(log.action).tone === 'danger').length
  const emailFailureCount = auditLogs.filter((log) => failedEmailActions.has(log.action)).length

  const resetFilters = () => {
    setCategoryFilter('all')
    setQuery('')
    setDateFrom('')
    setDateTo('')
    setIssuesOnly(false)
    setQuickFilter('')
  }

  const applyQuickFilter = (filter) => {
    setCategoryFilter('all')
    setQuery('')
    setDateFrom('')
    setDateTo('')
    setIssuesOnly(false)
    setQuickFilter(filter)
    if (filter === 'ordersToday') {
      setCategoryFilter('orders')
      setDateFrom(today)
      setDateTo(today)
    } else if (filter === 'shipmentsToday') {
      setCategoryFilter('shipping')
      setDateFrom(today)
      setDateTo(today)
    } else if (filter === 'issues') {
      setIssuesOnly(true)
    } else if (filter === 'emailFailures') {
      setCategoryFilter('shipping')
    }
  }

  const loadMore = async () => {
    if (!hasMore || loading || nextCursor === null) return
    await loadAuditLogs(nextCursor, true)
  }

  const activeChips = [
    ...(quickFilter ? [{
      id: 'quick',
      label: {
        ordersToday: 'Pesanan hari ini',
        shipmentsToday: 'Resi baru hari ini',
        issues: 'Hanya masalah',
        emailFailures: 'Email gagal',
      }[quickFilter],
      clear: () => {
        setQuickFilter('')
        setIssuesOnly(false)
        if (quickFilter === 'ordersToday' || quickFilter === 'shipmentsToday') {
          setDateFrom('')
          setDateTo('')
          setCategoryFilter('all')
        }
        if (quickFilter === 'emailFailures') setCategoryFilter('all')
      },
    }] : []),
    ...(categoryFilter !== 'all' && !quickFilter ? [{
      id: 'category',
      label: `Kelompok: ${auditCategories.find(({ id }) => id === categoryFilter)?.label || categoryFilter}`,
      clear: () => { setCategoryFilter('all'); },
    }] : []),
    ...(query ? [{ id: 'query', label: `Cari: ${query}`, clear: () => { setQuery(''); } }] : []),
    ...(dateFrom && quickFilter === '' ? [{ id: 'dateFrom', label: `Dari: ${dateFrom}`, clear: () => { setDateFrom(''); } }] : []),
    ...(dateTo && quickFilter === '' ? [{ id: 'dateTo', label: `Sampai: ${dateTo}`, clear: () => { setDateTo(''); } }] : []),
    ...(issuesOnly && quickFilter !== 'issues' ? [{
      id: 'issuesOnly',
      label: 'Hanya masalah',
      clear: () => { setIssuesOnly(false); },
    }] : []),
  ]

  const refreshAudit = async () => {
    await loadAuditLogs()
  }

  return (
    <section aria-label="Admin activity history">
      <div className="mb-6 border-b border-[#D8D8D4] pb-4">
        <p className="nav-label text-[#8A8A86]">Security & operations</p>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-4xl">Riwayat Aktivitas</h2>
            <p className="mt-2 text-sm text-[#686864]">Ringkasan perubahan pesanan, pengiriman, stok, dan pengaturan toko.</p>
          </div>
          <button type="button" disabled={loading} className="border border-[#D8D8D4] bg-white px-4 py-3 text-[10px] uppercase tracking-[0.16em] text-[#686864] disabled:opacity-50" onClick={refreshAudit}>
            Muat ulang
          </button>
        </div>
      </div>

      <div className="mb-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { id: 'ordersToday', label: 'Pesanan hari ini', count: todayOrderKeys.size, icon: CheckCircle2 },
          { id: 'shipmentsToday', label: 'Resi baru hari ini', count: todayShipmentKeys.size, icon: PackageCheck },
          { id: 'issues', label: 'Perlu perhatian', count: attentionCount, icon: AlertTriangle },
          { id: 'emailFailures', label: 'Email gagal', count: emailFailureCount, icon: MailWarning },
        ].map(({ id, label, count, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={quickFilter === id}
            className={`border bg-white p-4 text-left transition-colors hover:bg-[#F7F7F5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#686864] ${quickFilter === id ? 'border-[#686864]' : 'border-[#D8D8D4]'}`}
            onClick={() => applyQuickFilter(quickFilter === id ? '' : id)}
          >
            <span className="flex items-center justify-between gap-3 text-[#686864]">
              <span className="nav-label">{label}</span>
              <Icon aria-hidden="true" className="h-4 w-4" />
            </span>
            <span className="mt-3 block font-display text-3xl">{count}</span>
          </button>
        ))}
      </div>

      <div className="sticky top-20 z-20 mb-6 border-y border-[#D8D8D4] bg-[#F7F7F5]/95 py-3 backdrop-blur-sm">
        <button
          type="button"
          aria-expanded={filtersOpen}
          className="mb-3 flex w-full items-center justify-between text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#686864] md:hidden"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <span className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-[#686864]">
            <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
            Filter aktivitas
          </span>
          <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
        </button>
        <div className={`${filtersOpen ? 'grid' : 'hidden'} gap-3 md:grid md:grid-cols-[1fr_1.2fr_auto_auto_auto] md:items-end`}>
          <fieldset>
            <legend className="mb-2 text-[10px] uppercase tracking-[0.16em] text-[#8A8A86]">Kelompok</legend>
            <div className="flex flex-wrap gap-1.5">
              {auditCategories.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={categoryFilter === id}
                  className={`border px-2.5 py-2 text-[10px] tracking-wide focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#686864] ${categoryFilter === id ? 'border-black bg-black text-white' : 'border-[#D8D8D4] bg-white text-[#686864]'}`}
                  onClick={() => { setCategoryFilter(id); setQuickFilter(''); }}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className="mb-2 block text-[10px] uppercase tracking-[0.16em] text-[#8A8A86]">Cari pesanan, pelanggan, resi</span>
            <span className="flex items-center gap-2 border border-[#D8D8D4] bg-white px-3">
              <Search aria-hidden="true" className="h-4 w-4 text-[#8A8A86]" />
              <input
                type="search"
                value={query}
                onChange={(event) => { setQuery(event.target.value); setQuickFilter(''); }}
                placeholder="Nomor order, nama, atau resi"
                className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none"
              />
            </span>
          </label>
          <label className="block">
            <span className="mb-2 block text-[10px] uppercase tracking-[0.16em] text-[#8A8A86]">Dari tanggal</span>
            <input type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setQuickFilter(''); }} className="w-full border border-[#D8D8D4] bg-white px-2 py-2.5 text-sm" />
          </label>
          <label className="block">
            <span className="mb-2 block text-[10px] uppercase tracking-[0.16em] text-[#8A8A86]">Sampai tanggal</span>
            <input type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setQuickFilter(''); }} className="w-full border border-[#D8D8D4] bg-white px-2 py-2.5 text-sm" />
          </label>
          <label className="flex items-center gap-2 border border-[#D8D8D4] bg-white px-3 py-2.5 text-xs text-[#686864] md:justify-center">
            <input type="checkbox" checked={issuesOnly} onChange={(event) => { setIssuesOnly(event.target.checked); setQuickFilter(''); }} className="accent-[#686864]" />
            Hanya masalah
          </label>
        </div>
        {(activeChips.length > 0) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {activeChips.map(({ id, label, clear }) => (
              <button
                key={id}
                type="button"
                className="inline-flex items-center gap-2 border border-[#D8D8D4] bg-white px-2.5 py-1.5 text-[10px] text-[#686864] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#686864]"
                onClick={clear}
              >
                {label}
                <X aria-hidden="true" className="h-3 w-3" />
              </button>
            ))}
            <button type="button" className="text-[10px] uppercase tracking-[0.14em] text-[#686864] underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={resetFilters}>
              Atur ulang filter
            </button>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 border border-[#8A4038]/35 bg-white px-4 py-3 text-sm text-[#8A4038]">
          <span>Riwayat aktivitas belum dapat dimuat. {error}</span>
          <button type="button" disabled={loading} className="border border-[#D8D8D4] px-3 py-2 text-[10px] uppercase tracking-[0.14em] disabled:opacity-50" onClick={() => loadAuditLogs()}>
            Coba lagi
          </button>
        </div>
      )}

      {supplementalHistoryTruncated && (
        <p role="status" className="mb-4 border border-[#D8D8D4] bg-white px-4 py-3 text-xs text-[#686864]">
          Sebagian riwayat order terpotong karena batas pemuatan event tambahan.
        </p>
      )}

      {loading && auditLogs.length === 0 ? (
        <div aria-label="Memuat riwayat aktivitas" aria-busy="true" className="space-y-4">
          {[0, 1, 2].map((item) => (
            <div key={item} className="border border-[#D8D8D4] bg-white p-5 motion-safe:animate-pulse">
              <div className="h-5 w-40 bg-[#E8E7E2]" />
              <div className="mt-3 h-3 w-56 bg-[#E8E7E2]" />
              <div className="mt-6 h-12 border-l-2 border-[#E8E7E2] pl-4">
                <div className="h-3 w-48 bg-[#E8E7E2]" />
                <div className="mt-2 h-3 w-72 max-w-full bg-[#E8E7E2]" />
              </div>
            </div>
          ))}
        </div>
      ) : error && auditLogs.length === 0 ? null : filteredGroups.length === 0 ? (
        <p className="border border-[#D8D8D4] bg-white px-5 py-10 text-center text-sm text-[#686864]">
          Belum ada aktivitas yang cocok dengan filter ini.
        </p>
      ) : (
        <div className="space-y-4">
          {filteredGroups.map((group) => {
            const order = orders.find((item) => (
              String(item.id) === String(group.orderId) || item.orderNumber === group.orderNumber
            ))
            const orderNumber = group.orderNumber
            const isOpen = expandedOverrides[group.key] ?? group.hasDanger
            const paymentStatus = order?.paymentStatus
              || [...group.logs].reverse().find((log) => log.action === 'payment_status_changed')?.details?.to
            const shippingStatus = order?.shippingStatus
              || order?.fulfillmentStatus
              || [...group.logs].reverse().find((log) => log.action === 'shipping_status_changed')?.details?.to
            const customerName = group.customerName || order?.customerName

            return (
              <motion.article
                key={group.key}
                initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.18 }}
                className="border border-[#D8D8D4] bg-white"
              >
                <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    className="min-w-0 flex-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#686864]"
                    onClick={() => setExpandedOverrides((current) => ({ ...current, [group.key]: !isOpen }))}
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate font-display text-2xl sm:text-3xl">
                          {orderNumber || (group.orderId ? `Order #${group.orderId}` : 'Umum')}
                        </span>
                        {customerName && <span className="mt-1 block text-sm text-[#686864]">{customerName}</span>}
                      </span>
                      {isOpen
                        ? <ChevronDown aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-[#686864]" />
                        : <ChevronRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-[#686864]" />}
                    </span>
                    <span className="mt-3 flex flex-wrap gap-2">
                      {paymentStatus && (
                        <span className="border border-[#D8D8D4] px-2 py-1 text-[9px] uppercase tracking-[0.12em] text-[#686864]">
                          Pembayaran · {formatAuditStatus(paymentStatus, 'payment')}
                        </span>
                      )}
                      {shippingStatus && (
                        <span className="border border-[#D8D8D4] px-2 py-1 text-[9px] uppercase tracking-[0.12em] text-[#686864]">
                          Pengiriman · {formatAuditStatus(shippingStatus, order?.shippingStatus ? 'shipping' : 'order')}
                        </span>
                      )}
                    </span>
                  </button>
                  {group.orderId && (
                    <button
                      type="button"
                      className="w-fit shrink-0 border border-[#D8D8D4] px-3 py-2 text-[10px] uppercase tracking-[0.14em] text-[#686864] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#686864]"
                      onClick={() => onViewOrder({ ...group, orderNumber })}
                    >
                      Lihat order
                    </button>
                  )}
                </div>
                {isOpen && (
                  <ol className="space-y-3 border-t border-[#D8D8D4] bg-[#F7F7F5] px-4 py-5 sm:px-5">
                    {group.logs.map((log) => {
                      const action = formatAuditAction(log.action)
                      const Icon = auditIcons[action.icon] || CircleHelp
                      const summary = formatAuditSummary(log)
                      return (
                        <li key={log.id} className={`relative ml-2 border-l-2 py-1 pl-4 ${action.tone === 'danger' ? 'border-[#8A4038]' : 'border-[#D8D8D4]'}`}>
                          <span className={`absolute -left-[13px] top-1 flex h-6 w-6 items-center justify-center border bg-[#F7F7F5] ${auditToneClasses[action.tone]}`}>
                            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                          </span>
                          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                            <h3 className={`inline-flex border px-2 py-1 text-[10px] font-medium uppercase tracking-[0.12em] ${auditToneClasses[action.tone]}`}>
                              {action.label}
                            </h3>
                            <time className="text-[10px] tracking-wide text-[#686864]" dateTime={log.createdAt}>{formatAuditTime(log.createdAt)}</time>
                          </div>
                          <p className="mt-1 text-xs text-[#686864]">{formatAuditActor(log)}</p>
                          {summary && <p className="mt-2 text-sm text-[#333330]">{summary}</p>}
                          <details className="mt-2 max-w-2xl">
                            <summary className="w-fit cursor-pointer text-[10px] uppercase tracking-[0.14em] text-[#686864] underline underline-offset-4 focus-visible:outline focus-visible:outline-2">
                              Detail teknis
                            </summary>
                            <pre className="mt-2 max-h-48 overflow-auto border border-[#D8D8D4] bg-[#F1F0EB] p-3 font-mono text-[10px] leading-relaxed text-[#686864]">
                              {JSON.stringify(log.details || {}, null, 2)}
                            </pre>
                          </details>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </motion.article>
            )
          })}
        </div>
      )}
      {loading && auditLogs.length > 0 && (
        <p role="status" className="mt-3 text-xs text-[#686864]">Memuat aktivitas tambahan…</p>
      )}
      {hasMore && (
        <div className="mt-6 text-center">
          <button
            type="button"
            disabled={loading}
            className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.18em] text-[#686864] hover:bg-[#F7F7F5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#686864] disabled:opacity-50"
            onClick={loadMore}
          >
            {loading ? 'Memuat' : 'Muat lebih'}
          </button>
        </div>
      )}
    </section>
  )
}

function getCheckoutAddress(form) {
  return {
    name: `${form.firstName} ${form.lastName}`.trim(),
    email: form.email,
    phone: form.phone,
    address: form.address,
    district: form.district,
    city: form.city,
    province: form.province,
    postalCode: form.postalCode,
    country: form.country,
  }
}

function App() {
  const reduceMotion = useReducedMotion()
  const [currentView, setCurrentViewState] = useState(() => {
    if (window.location.pathname === '/admin') return 'admin'
    const searchParams = new URLSearchParams(window.location.search)
    if (searchParams.has('product')) return 'pdp'
    const requestedView = searchParams.get('view')
    return ['orders', 'order-status'].includes(requestedView) ? requestedView : 'home'
  })
  const setCurrentView = (view) => {
    const nextView = typeof view === 'function' ? view(currentView) : view
    setCurrentViewState(nextView)
  }
  const [collectionMode, setCollectionMode] = useState('new')
  const [productCatalog, setProductCatalog] = useState([])
  const [productCatalogLoaded, setProductCatalogLoaded] = useState(false)
  const [articles, setArticles] = useState(initialArticles)
  const [selectedProductId, setSelectedProductId] = useState(() => {
    const requestedProductId = Number(new URLSearchParams(window.location.search).get('product'))
    return Number.isSafeInteger(requestedProductId) && requestedProductId > 0 ? requestedProductId : 1
  })
  const [selectedArticle, setSelectedArticle] = useState(null)
  const [selectedSize, setSelectedSize] = useState('')
  const [bag, setBag] = useState([])
  const [bagReady, setBagReady] = useState(false)
  const [bagNotice, setBagNotice] = useState('')
  const [cartOpen, setCartOpen] = useState(false)
  const [quickAddProduct, setQuickAddProduct] = useState(null)
  const [quickAddSize, setQuickAddSize] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [wishlist, setWishlist] = useState([])
  const [wishlistError, setWishlistError] = useState('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [headerSolid, setHeaderSolid] = useState(false)
  const [selectedFilter, setSelectedFilter] = useState('All')
  const [priceFilter, setPriceFilter] = useState('all')
  const [sortOrder, setSortOrder] = useState('recommended')
  const [checkoutStep, setCheckoutStep] = useState(0)
  const [error, setError] = useState('')
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [showSuccess, setShowSuccess] = useState(false)
  const [openAccordion, setOpenAccordion] = useState('composition')
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false)
  const [checkoutSummaryOpen, setCheckoutSummaryOpen] = useState(false)
  const [user, setUser] = useState(null)
  const [authMode, setAuthMode] = useState('login')
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', confirmPassword: '' })
  const [authError, setAuthError] = useState('')
  const [authNotice, setAuthNotice] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [adminLoginForm, setAdminLoginForm] = useState({ email: '', password: '' })
  const [adminLoginError, setAdminLoginError] = useState('')
  const [adminLoginBusy, setAdminLoginBusy] = useState(false)
  const [checkoutForm, setCheckoutForm] = useState({ firstName: '', lastName: '', email: '', phone: '', address: '', district: '', city: '', province: '', postalCode: '', country: 'Indonesia' })
  const [checkoutError, setCheckoutError] = useState('')
  const [checkoutMissingFields, setCheckoutMissingFields] = useState([])
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [shippingRates, setShippingRates] = useState([])
  const [selectedShippingRateId, setSelectedShippingRateId] = useState('')
  const [shippingRatesLoading, setShippingRatesLoading] = useState(false)
  const [shippingRatesDebouncing, setShippingRatesDebouncing] = useState(false)
  const [shippingRatesError, setShippingRatesError] = useState('')
  const [shippingRatesReloadCount, setShippingRatesReloadCount] = useState(0)
  const [paymentOrderStatus, setPaymentOrderStatus] = useState(null)
  const [paymentOrderStatusLoading, setPaymentOrderStatusLoading] = useState(false)
  const [paymentOrderStatusError, setPaymentOrderStatusError] = useState('')
  const [orderNumber, setOrderNumber] = useState('')
  const [completedOrder, setCompletedOrder] = useState(null)
  const [orderConfirmation, setOrderConfirmation] = useState(() => readOrderConfirmation())
  const [guestOrderContact, setGuestOrderContact] = useState(() => readGuestOrderContact())
  const [guestAccountOfferDismissed, setGuestAccountOfferDismissed] = useState(false)
  const [copiedCustomerTrackingId, setCopiedCustomerTrackingId] = useState('')
  const [customerTrackingCopyError, setCustomerTrackingCopyError] = useState('')
  const [customerTrackingPanels, setCustomerTrackingPanels] = useState({})
  const [customerTrackingLoadingId, setCustomerTrackingLoadingId] = useState('')
  const [customerTrackingErrors, setCustomerTrackingErrors] = useState({})
  const [adminTrackingLoadingId, setAdminTrackingLoadingId] = useState('')
  const [customerOrders, setCustomerOrders] = useState([])
  const [orderHistoryLoading, setOrderHistoryLoading] = useState(false)
  const [orderHistoryError, setOrderHistoryError] = useState('')
  const [adminTab, setAdminTab] = useState('products')
  const [adminProducts, setAdminProducts] = useState([])
  const [adminArticles, setAdminArticles] = useState([])
  const [adminOrders, setAdminOrders] = useState([])
  const [inventoryDraft, setInventoryDraft] = useState({})
  const [shipmentDraft, setShipmentDraft] = useState({})
  const [adminProductQuery, setAdminProductQuery] = useState('')
  const [adminOrderQuery, setAdminOrderQuery] = useState('')
  const [adminOrderStatusFilter, setAdminOrderStatusFilter] = useState('all')
  const [lowStockOnly, setLowStockOnly] = useState(false)
  const [expandedOrderId, setExpandedOrderId] = useState(null)
  const [cmsLoading, setCmsLoading] = useState(false)
  const [cmsSaving, setCmsSaving] = useState(false)
  const [imageUploadBusy, setImageUploadBusy] = useState(false)
  const [cmsError, setCmsError] = useState('')
  const [cmsNotice, setCmsNotice] = useState('')
  const [editingProductId, setEditingProductId] = useState(null)
  const [productPackageErrors, setProductPackageErrors] = useState({})
  const [editingArticleId, setEditingArticleId] = useState(null)
  const [productDraft, setProductDraft] = useState({ name: '', price: '', category: 'Outerwear', color: '', material: '', audience: 'women', sizes: 'XS, S, M, L', gallery: '', description: '', weightGrams: '', lengthCm: '', widthCm: '', heightCm: '', isFeatured: false })
  const [articleDraft, setArticleDraft] = useState({ category: '', title: '', image: '', alt: '', excerpt: '', body: '', status: 'draft' })
  const productFormRef = useRef(null)
  const articleFormRef = useRef(null)
  const adminOrdersRef = useRef(null)
  const checkoutFormRef = useRef(null)
  const mobileMenuButtonRef = useRef(null)
  const mobileMenuPanelRef = useRef(null)
  const mobileMenuWasOpenRef = useRef(false)
  const checkoutIdempotencyRef = useRef({ key: '', fingerprint: '' })
  const lastRatesRequestKeyRef = useRef('')
  const lastRatesRequestAtRef = useRef(0)
  const observedRatesRequestKeyRef = useRef('')
  const handledRatesReloadCountRef = useRef(0)
  const ratesRateLimitBlockedRef = useRef(false)
  const orderStatusTokenRef = useRef('')
  const favoriteRequestsRef = useRef(new Set())
  const emailVerificationStartedRef = useRef(false)
  const resetPasswordStartedRef = useRef(false)
  const resetPasswordTokenRef = useRef('')
  const [contactDetails, setContactDetails] = useState(initialContactDetails)
  const [contactDraft, setContactDraft] = useState(initialContactDetails)
  const shippingRequestKey = JSON.stringify({
    address: getCheckoutAddress(checkoutForm),
    items: bag.map(({ id, size, quantity }) => ({ id, size, quantity })),
  })

  const syncCheckoutFormFromDom = useCallback(() => {
    const formElement = checkoutFormRef.current
    if (!formElement) return checkoutForm

    const nextForm = { ...checkoutForm }
    const changedFields = []
    for (const element of formElement.elements) {
      if (!element.name || !Object.prototype.hasOwnProperty.call(nextForm, element.name)) continue
      if (nextForm[element.name] === element.value) continue
      nextForm[element.name] = element.value
      changedFields.push(element.name)
    }

    if (changedFields.length > 0) {
      const fieldMap = {
        firstName: 'contactName',
        lastName: 'contactName',
        email: 'contactEmail',
        phone: 'contactPhone',
      }
      const changedValidationFields = changedFields.map((field) => fieldMap[field] || field)
      setCheckoutForm(nextForm)
      setCheckoutMissingFields((fields) => fields.filter((field) => !changedValidationFields.includes(field)))
      setCheckoutError('')
    }
    return nextForm
  }, [checkoutForm])

  const refreshPaymentOrderStatus = useCallback(async () => {
    setPaymentOrderStatusLoading(true)
    setPaymentOrderStatusError('')
    try {
      const { order } = await requestJSON('/api/order-status', {
        method: 'POST',
      })
      setPaymentOrderStatus(order)
    } catch (requestError) {
      setPaymentOrderStatusError(mapCheckoutError(requestError))
    } finally {
      setPaymentOrderStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    const handleScroll = () => setHeaderSolid(window.scrollY > 12)
    handleScroll()
    window.addEventListener('scroll', handleScroll)
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  useEffect(() => {
    const handlePopState = () => {
      if (window.location.pathname === '/admin') {
        setCurrentViewState('admin')
        return
      }
      const searchParams = new URLSearchParams(window.location.search)
      const requestedProductId = Number(searchParams.get('product'))
      if (Number.isSafeInteger(requestedProductId) && requestedProductId > 0) {
        setSelectedProductId(requestedProductId)
        setCurrentViewState('pdp')
        return
      }
      const requestedView = searchParams.get('view')
      setCurrentViewState(['orders', 'order-status'].includes(requestedView) ? requestedView : 'home')
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  useEffect(() => {
    if (mobileMenuOpen) {
      mobileMenuWasOpenRef.current = true
      mobileMenuPanelRef.current?.focus()
    } else if (mobileMenuWasOpenRef.current) {
      mobileMenuWasOpenRef.current = false
      mobileMenuButtonRef.current?.focus()
    }
  }, [mobileMenuOpen])

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [currentView, collectionMode, selectedProductId, selectedArticle])
  
  useEffect(() => {
    const canonicalPath = currentView === 'admin' ? '/admin' : '/'
    const searchParams = new URLSearchParams(window.location.search)
    if (currentView === 'pdp') searchParams.set('product', String(selectedProductId))
    else searchParams.delete('product')
    const replaceHistory = ['orders', 'order-status'].includes(currentView)
      && searchParams.get('view') === currentView
    if (currentView === 'orders' || currentView === 'order-status') {
      if (replaceHistory) searchParams.delete('view')
    }
    const remainingQuery = searchParams.toString()
    const nextUrl = `${canonicalPath}${remainingQuery ? `?${remainingQuery}` : ''}`
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history[replaceHistory ? 'replaceState' : 'pushState']({}, '', nextUrl)
    }
  }, [currentView, selectedProductId])

  useEffect(() => {
    fetch('/api/auth/me')
      .then((response) => response.json())
      .then(({ user: currentUser }) => {
        if (currentUser) {
          setUser(currentUser)
          setCheckoutForm((form) => ({ ...form, email: currentUser.email, firstName: currentUser.name.split(' ')[0], lastName: currentUser.name.split(' ').slice(1).join(' ') }))
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search)
    const resetToken = searchParams.get('resetPassword')
    if (resetToken) {
      if (!resetPasswordStartedRef.current) {
        resetPasswordStartedRef.current = true
        resetPasswordTokenRef.current = resetToken
        window.history.replaceState({}, '', window.location.pathname)
        setAuthOpen(true)
        setAuthMode('reset')
        setAuthError('')
        setAuthNotice('')
      }
      return
    }

    const token = searchParams.get('verifyEmail')
    if (!token || emailVerificationStartedRef.current) return
    emailVerificationStartedRef.current = true
    window.history.replaceState({}, '', window.location.pathname)
    setAuthOpen(true)
    setAuthMode('login')
    setAuthError('')
    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Unable to verify email.')
        setAuthNotice(result.message)
      })
      .catch((requestError) => setAuthNotice(requestError.message))
  }, [])

  useEffect(() => {
    let cancelled = false
    requestJSON('/api/products')
      .then(({ products }) => {
        if (cancelled) return
        setProductCatalog(products)
        const storedBag = readStoredBag()
        const reconciledBag = reconcileStoredBag(storedBag.items, products)
        setBag(reconciledBag.items)
        if (!storedBag.available) setBagNotice('Bag tersimpan tidak dapat diakses di perangkat ini.')
        else if (reconciledBag.removedCount) setBagNotice('Beberapa barang di bag sudah tidak tersedia dan telah dihapus.')
        setBagReady(true)
      })
      .catch(() => {
        if (!cancelled) setBagNotice('Bag belum dapat divalidasi. Muat ulang halaman untuk mencoba kembali.')
      })
      .finally(() => {
        if (!cancelled) setProductCatalogLoaded(true)
      })
    requestJSON('/api/journal').then(({ articles: publishedArticles }) => setArticles(publishedArticles)).catch(() => {})
    requestJSON('/api/settings/contact').then(({ contact }) => {
      setContactDetails(contact)
      setContactDraft(contact)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!bagReady) return
    if (!writeStoredBag(bag)) setBagNotice('Bag tidak dapat disimpan di perangkat ini.')
  }, [bag, bagReady])

  useEffect(() => {
    setBag((current) => current.flatMap((item) => {
      const product = productCatalog.find((candidate) => candidate.id === item.id)
      if (!product || !product.isActive || !product.sizes.includes(item.size)) return []
      const available = getAvailabilityLimit(product.stockBySize?.[item.size])
      if (available === 0) return []
      return [{ ...item, quantity: Math.min(item.quantity, available), price: product.price }]
    }))
  }, [productCatalog])

  useEffect(() => {
    if (currentView !== 'orders' || !user) return
    let cancelled = false
    setOrderHistoryLoading(true)
    requestJSON('/api/orders')
      .then(({ orders }) => {
        if (!cancelled) {
          setCustomerOrders(orders)
          setOrderHistoryError('')
        }
      })
      .catch((requestError) => {
        if (!cancelled) setOrderHistoryError(mapCheckoutError(requestError))
      })
      .finally(() => {
        if (!cancelled) setOrderHistoryLoading(false)
      })
    return () => { cancelled = true }
  }, [currentView, user])

  useEffect(() => {
    if (user?.role !== 'customer') {
      setWishlist([])
      return
    }
    let cancelled = false
    requestJSON('/api/favorites')
      .then(({ productIds }) => {
        if (!cancelled) {
          setWishlist(productIds)
          setWishlistError('')
        }
      })
      .catch((requestError) => {
        if (!cancelled) setWishlistError(requestError.message)
      })
    return () => { cancelled = true }
  }, [user])

  useEffect(() => {
    if (currentView !== 'checkout' || checkoutStep !== 1) return
    const synchronizedForm = syncCheckoutFormFromDom()
    const request = {
      address: getCheckoutAddress(synchronizedForm),
      items: bag.map(({ id, size, quantity }) => ({ id, size, quantity })),
    }
    const requestKey = JSON.stringify(request)
    const keyChanged = observedRatesRequestKeyRef.current !== requestKey
    if (keyChanged) observedRatesRequestKeyRef.current = requestKey

    const invalidFields = Object.keys(getCheckoutShippingValidationErrors(synchronizedForm))
    if (invalidFields.length || request.items.length === 0) {
      setShippingRatesLoading(false)
      setShippingRatesDebouncing(false)
      if (keyChanged) {
        setShippingRates([])
        setSelectedShippingRateId('')
        setShippingRatesError(request.items.length === 0 ? 'Keranjang kosong. Tambahkan produk sebelum memilih pengiriman.' : '')
        lastRatesRequestKeyRef.current = ''
      }
      return
    }

    let cancelled = false
    const manualReload = shippingRatesReloadCount > handledRatesReloadCountRef.current
    if (ratesRateLimitBlockedRef.current && !manualReload) {
      setShippingRatesLoading(false)
      setShippingRatesDebouncing(false)
      setShippingRatesError(mapCheckoutError({ status: 429 }))
      return
    }
    if (!manualReload && requestKey === lastRatesRequestKeyRef.current) {
      setShippingRatesLoading(false)
      setShippingRatesDebouncing(false)
      setShippingRatesError('')
      return
    }

    const waitForMinimumInterval = Math.max(0, 3000 - (Date.now() - lastRatesRequestAtRef.current))
    const waitForDebounce = manualReload ? 0 : 800
    const delay = Math.max(waitForDebounce, waitForMinimumInterval)
    setShippingRatesLoading(false)
    setShippingRatesDebouncing(true)
    setShippingRatesError('')
    const requestTimer = window.setTimeout(async () => {
      if (cancelled) return
      setShippingRatesDebouncing(false)
      setShippingRatesLoading(true)
      setShippingRatesError('')
      lastRatesRequestAtRef.current = Date.now()
      if (manualReload) handledRatesReloadCountRef.current = shippingRatesReloadCount

      try {
        const { rates } = await requestJSON('/api/shipping/rates', {
          method: 'POST',
          body: JSON.stringify(request),
        })
        if (cancelled) return
        if (!Array.isArray(rates) || rates.length === 0) {
          setShippingRatesError('Layanan pengiriman belum tersedia untuk alamat ini. Periksa alamat atau coba kembali nanti.')
          return
        }
        ratesRateLimitBlockedRef.current = false
        lastRatesRequestKeyRef.current = requestKey
        setShippingRates(rates)
        setSelectedShippingRateId(rates.reduce((lowest, rate) => rate.price < lowest.price ? rate : lowest).id)
      } catch (requestError) {
        if (cancelled) return
        if (requestError.status === 429) {
          ratesRateLimitBlockedRef.current = true
          setShippingRatesError(mapCheckoutError(requestError))
          return
        }
        if (requestError.status === 400 && Array.isArray(requestError.data?.missingFields)) {
          setCheckoutMissingFields(requestError.data.missingFields)
        }
        setShippingRatesError(mapCheckoutError(requestError))
      } finally {
        if (!cancelled) setShippingRatesLoading(false)
      }
    }, delay)
    return () => {
      cancelled = true
      window.clearTimeout(requestTimer)
    }
  }, [bag, checkoutStep, currentView, shippingRatesReloadCount, shippingRequestKey, syncCheckoutFormFromDom])

  useEffect(() => {
    if (currentView === 'order-status') refreshPaymentOrderStatus()
  }, [currentView, refreshPaymentOrderStatus])

  useEffect(() => {
    if (currentView !== 'admin' || user?.role !== 'admin') return
    let cancelled = false
    setCmsLoading(true)
    Promise.all([
      requestJSON('/api/admin/products'),
      requestJSON('/api/admin/articles'),
      requestJSON('/api/admin/orders'),
    ])
      .then(([{ products }, { articles: cmsArticles }, { orders }]) => {
        if (cancelled) return
        setAdminProducts(products)
        setAdminArticles(cmsArticles)
        setAdminOrders(orders)
        setCmsError('')
      })
      .catch((requestError) => {
        if (!cancelled) setCmsError(requestError.message)
      })
      .finally(() => {
        if (!cancelled) setCmsLoading(false)
      })
    return () => { cancelled = true }
  }, [currentView, user])

  const activeCatalog = collectionMode === 'men'
    ? productCatalog.filter((product) => product.audience === 'men')
    : collectionMode === 'women'
      ? productCatalog.filter((product) => product.audience === 'women')
      : collectionMode === 'accessories'
      ? productCatalog.filter((product) => product.category === 'Accessories')
      : productCatalog
  const selectedProduct = productCatalog.find((item) => item.id === selectedProductId)
    || (currentView === 'pdp' ? null : activeCatalog[0])

  useEffect(() => {
    const productPage = currentView === 'pdp' ? selectedProduct : null
    const canonicalUrl = productPage
      ? `${window.location.origin}/?product=${encodeURIComponent(productPage.id)}`
      : `${window.location.origin}/`
    const pageTitle = productPage ? `${productPage.name} | AUREVÉ` : DEFAULT_PAGE_TITLE
    const rawDescription = productPage?.description?.trim() || DEFAULT_PAGE_DESCRIPTION
    const pageDescription = rawDescription.length > 160
      ? `${rawDescription.slice(0, 157).trimEnd()}...`
      : rawDescription
    const shareImage = new URL(
      productPage?.gallery?.[0] || DEFAULT_SHARE_IMAGE,
      window.location.origin,
    ).href
    const setMetaContent = (selector, content) => {
      const element = document.querySelector(selector)
      if (element) element.setAttribute('content', content)
    }

    document.title = pageTitle
    setMetaContent('meta[name="description"]', pageDescription)
    setMetaContent('meta[property="og:title"]', pageTitle)
    setMetaContent('meta[property="og:description"]', pageDescription)
    setMetaContent('meta[property="og:image"]', shareImage)
    setMetaContent('meta[property="og:url"]', canonicalUrl)
    setMetaContent('meta[property="og:type"]', productPage ? 'product' : 'website')
    setMetaContent('meta[name="twitter:title"]', pageTitle)
    setMetaContent('meta[name="twitter:description"]', pageDescription)
    setMetaContent('meta[name="twitter:image"]', shareImage)
    const canonical = document.querySelector('link[rel="canonical"]')
    if (canonical) canonical.setAttribute('href', canonicalUrl)

    const jsonLd = document.getElementById('aureve-jsonld')
    if (!jsonLd) return
    if (productPage) {
      const hasStock = productPage.sizes.some((size) => ['available', 'low'].includes(productPage.stockBySize?.[size]))
      jsonLd.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: productPage.name,
        description: productPage.description,
        image: productPage.gallery,
        offers: {
          '@type': 'Offer',
          priceCurrency: productPage.currencyCode || 'IDR',
          price: String(productPage.price),
          availability: `https://schema.org/${hasStock ? 'InStock' : 'OutOfStock'}`,
          url: canonicalUrl,
        },
      })
    } else {
      jsonLd.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'AUREVÉ',
        url: `${window.location.origin}/`,
      })
    }
  }, [currentView, selectedProduct])

  const activeFilterOptions = ['All', ...new Set(activeCatalog.map((product) => product.category))]
  const filteredProducts = activeCatalog
    .filter((product) => selectedFilter === 'All' || product.category === selectedFilter)
    .filter((product) => {
      if (priceFilter === 'under-3m') return product.price < 3000000
      if (priceFilter === '3m-6m') return product.price >= 3000000 && product.price < 6000000
      if (priceFilter === '6m-9m') return product.price >= 6000000 && product.price <= 9000000
      if (priceFilter === 'over-9m') return product.price > 9000000
      return true
    })
    .sort((first, second) => {
      if (sortOrder === 'price-low') return first.price - second.price
      if (sortOrder === 'price-high') return second.price - first.price
      if (sortOrder === 'name') return first.name.localeCompare(second.name)
      return first.id - second.id
    })
  const normalizedSearchQuery = searchQuery.trim().toLocaleLowerCase()
  const searchProducts = productCatalog.filter((product) => {
    const searchableText = [product.name, product.category, product.color, product.material, product.description]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase()
    return !normalizedSearchQuery || searchableText.includes(normalizedSearchQuery)
  }).slice(0, normalizedSearchQuery ? 6 : 4)
  const searchArticles = normalizedSearchQuery
    ? articles.filter((article) => [article.title, article.category, article.excerpt, article.body]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase()
      .includes(normalizedSearchQuery))
      .slice(0, 3)
    : []
  const bestSellingProducts = [...productCatalog]
    .filter((product) => product.isFeatured)
    .sort((first, second) => first.id - second.id)
    .slice(0, 4)
  const featuredHomeProducts = bestSellingProducts.length ? bestSellingProducts : productCatalog.slice(0, 4)
  const homeCollections = [
    { mode: 'women', label: 'Women', detail: 'Soft structure, considered layers', product: productCatalog.find((product) => product.audience === 'women') },
    { mode: 'men', label: 'Men', detail: 'Modern form, everyday ease', product: productCatalog.find((product) => product.audience === 'men') },
    { mode: 'accessories', label: 'Accessories', detail: 'The finishing details', product: productCatalog.find((product) => product.category === 'Accessories') },
  ].filter((collection) => collection.product)

  const openCollection = (mode = 'new') => {
    setCollectionMode(mode)
    setSelectedFilter('All')
    setPriceFilter('all')
    setSortOrder('recommended')
    setCurrentView('plp')
  }

  const navigateHome = () => {
    setCurrentView('home')
    setMobileMenuOpen(false)
  }

  const closeMobileMenu = () => setMobileMenuOpen(false)

  const openProduct = (product) => {
    setSelectedProductId(product.id)
    setSelectedImageIndex(0)
    setSelectedSize('')
    setSizeGuideOpen(false)
    setError('')
    setCurrentView('pdp')
  }

  const subtotal = bag.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const bagItemCount = bag.reduce((count, item) => count + item.quantity, 0)
  const checkoutItemCount = showSuccess ? completedOrder?.itemCount || 0 : bagItemCount
  const selectedShippingRate = lastRatesRequestKeyRef.current === shippingRequestKey
    ? shippingRates.find((rate) => rate.id === selectedShippingRateId)
    : undefined
  const shipping = selectedShippingRate?.price ?? 0
  const total = subtotal + shipping
  const remainingForFreeShipping = getRemainingForFreeShipping(subtotal, FREE_SHIPPING_THRESHOLD)
  const cheapestShippingRate = shippingRates.reduce((cheapest, rate) => (
    !cheapest || rate.price < cheapest.price ? rate : cheapest
  ), null)
  const categorySizeOptions = [...new Set(productCatalog
    .filter((product) => product.category === selectedProduct?.category)
    .flatMap((product) => product.sizes))]
    .sort((first, second) => {
      if (first === 'One Size') return 1
      if (second === 'One Size') return -1
      return sizeOptions.indexOf(first) - sizeOptions.indexOf(second)
    })
  const selectedSizeAvailability = selectedProduct?.stockBySize?.[selectedSize] ?? 'out'
  const canAddSelectedSize = Boolean(
    selectedProduct && selectedSize && selectedProduct.sizes.includes(selectedSize) && selectedSizeAvailability !== 'out',
  )
  const addToBagReason = !selectedProduct
    ? ''
    : !selectedProduct.sizes.some((size) => selectedProduct.stockBySize?.[size] !== 'out')
      ? 'Semua ukuran sedang habis.'
      : !selectedSize
        ? 'Pilih ukuran terlebih dahulu.'
        : selectedSizeAvailability === 'out'
          ? 'Ukuran ini sedang habis.'
          : ''
  const summaryItems = showSuccess ? completedOrder?.items || [] : bag
  const summarySubtotal = showSuccess ? completedOrder?.subtotal || 0 : subtotal
  const summaryShipping = showSuccess ? completedOrder?.shipping || 0 : selectedShippingRate?.price ?? null
  const summaryTotal = showSuccess ? completedOrder?.total || 0 : total

  const updateCheckoutField = (field, value) => {
    setCheckoutForm((form) => form[field] === value ? form : { ...form, [field]: value })
    const fieldMap = {
      firstName: 'contactName',
      lastName: 'contactName',
      email: 'contactEmail',
      phone: 'contactPhone',
    }
    const validationField = fieldMap[field] || field
    setCheckoutMissingFields((fields) => {
      const nextFields = fields.filter((missingField) => missingField !== validationField)
      return nextFields.length === fields.length ? fields : nextFields
    })
    setCheckoutError('')
  }

  const handleReloadShippingRates = () => {
    if (shippingRatesLoading) return
    const synchronizedForm = syncCheckoutFormFromDom()
    const invalidFields = Object.keys(getCheckoutShippingValidationErrors(synchronizedForm))
    if (invalidFields.length > 0) {
      setCheckoutMissingFields(invalidFields)
      return
    }
    ratesRateLimitBlockedRef.current = false
    setShippingRatesReloadCount((count) => count + 1)
  }

  const handleToggleFavorite = async (productId) => {
    if (user?.role !== 'customer') {
      setAuthMode('login')
      setAuthError('')
      setAuthNotice('')
      setAuthOpen(true)
      return
    }
    if (favoriteRequestsRef.current.has(productId)) return

    favoriteRequestsRef.current.add(productId)
    setWishlistError('')
    const wasSaved = wishlist.includes(productId)
    setWishlist((current) => wasSaved
      ? current.filter((id) => id !== productId)
      : [...current, productId])
    try {
      await requestJSON(`/api/favorites/${productId}`, { method: wasSaved ? 'DELETE' : 'POST' })
    } catch (requestError) {
      setWishlist((current) => wasSaved
        ? current.includes(productId) ? current : [...current, productId]
        : current.filter((id) => id !== productId))
      setWishlistError(requestError.message)
    } finally {
      favoriteRequestsRef.current.delete(productId)
    }
  }

  const handleAuthSubmit = async (event) => {
    event.preventDefault()
    setAuthError('')
    setAuthNotice('')
    setAuthBusy(true)
    try {
      if (authMode === 'forgot') {
        const response = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: authForm.email }),
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Unable to send reset link.')
        setAuthNotice(result.message)
        return
      }

      if (authMode === 'reset') {
        if (authForm.password !== authForm.confirmPassword) {
          throw new Error('Passwords do not match.')
        }
        if (authForm.password.length < 8 || authForm.password.length > 128) {
          throw new Error('Password must be between 8 and 128 characters.')
        }
        if (new TextEncoder().encode(authForm.password).length > 72) {
          throw new Error('Password must be no more than 72 bytes.')
        }

        const response = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: resetPasswordTokenRef.current, password: authForm.password }),
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Unable to reset password.')
        setAuthNotice(result.message)
        setAuthForm({ name: '', email: '', password: '', confirmPassword: '' })
        setAuthMode('login')
        window.history.replaceState({}, '', window.location.pathname)
        return
      }

      const requestBody = authMode === 'register'
        ? { name: authForm.name, email: authForm.email, password: authForm.password }
        : { email: authForm.email, password: authForm.password }
      const response = await fetch(`/api/auth/${authMode === 'register' ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to sign in.')
      if (authMode === 'register') {
        setAuthNotice(result.message)
        setAuthForm((form) => ({ ...form, password: '', confirmPassword: '' }))
        setAuthMode('login')
        if (authForm.email.trim().toLowerCase() === guestOrderContact?.email.toLowerCase()) {
          window.sessionStorage.removeItem(GUEST_ORDER_CONTACT_KEY)
          setGuestOrderContact(null)
        }
        return
      }
      setUser(result.user)
      setCheckoutForm((form) => ({ ...form, firstName: result.user.name.split(' ')[0], lastName: result.user.name.split(' ').slice(1).join(' '), email: result.user.email }))
      setAuthOpen(false)
      setAuthForm({ name: '', email: '', password: '', confirmPassword: '' })
    } catch (requestError) {
      if (authMode === 'forgot' || authMode === 'reset') setAuthNotice(requestError.message)
      else setAuthError(requestError.message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handleAdminLogin = async (event) => {
    event.preventDefault()
    setAdminLoginError('')
    setAdminLoginBusy(true)
    try {
      const response = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(adminLoginForm),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to sign in to the CMS.')
      setUser(result.user)
      setAdminLoginForm({ email: '', password: '' })
    } catch (requestError) {
      setAdminLoginError(requestError.message)
    } finally {
      setAdminLoginBusy(false)
    }
  }

  const handleLogout = async () => {
    await fetch(user?.role === 'admin' ? '/api/admin/auth/logout' : '/api/auth/logout', { method: 'POST' })
    setUser(null)
    setWishlist([])
    setWishlistError('')
    setAuthOpen(false)
  }

  const rememberGuestOrderContact = (form) => {
    if (user) return
    const contact = {
      name: `${form.firstName} ${form.lastName}`.trim(),
      email: form.email.trim(),
    }
    setGuestOrderContact(contact)
    setGuestAccountOfferDismissed(false)
    try {
      window.sessionStorage.setItem(GUEST_ORDER_CONTACT_KEY, JSON.stringify(contact))
    } catch {
      console.warn('Guest account details could not be saved for this browser session.')
    }
  }

  const dismissGuestAccountOffer = () => {
    window.sessionStorage.removeItem(GUEST_ORDER_CONTACT_KEY)
    setGuestOrderContact(null)
    setGuestAccountOfferDismissed(true)
  }

  const openGuestAccountRegistration = () => {
    if (!guestOrderContact) return
    setAuthMode('register')
    setAuthError('')
    setAuthNotice('')
    setAuthForm((form) => ({
      ...form,
      name: guestOrderContact.name,
      email: guestOrderContact.email,
      password: '',
      confirmPassword: '',
    }))
    setAuthOpen(true)
  }

  const copyCustomerTrackingNumber = async (order) => {
    setCustomerTrackingCopyError('')
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(order.trackingNumber)
      const orderId = String(order.id)
      setCopiedCustomerTrackingId(orderId)
      window.setTimeout(() => {
        setCopiedCustomerTrackingId((current) => current === orderId ? '' : current)
      }, 1800)
    } catch {
      setCustomerTrackingCopyError(String(order.id))
    }
  }

  const loadCustomerTracking = async (order) => {
    const orderId = String(order.id)
    setCustomerTrackingLoadingId(orderId)
    setCustomerTrackingErrors((current) => ({ ...current, [orderId]: '' }))
    try {
      const { tracking } = await requestJSON(
        `/api/orders/${encodeURIComponent(order.orderNumber)}/tracking`,
      )
      setCustomerTrackingPanels((current) => ({
        ...current,
        [orderId]: { ...tracking, isOpen: current[orderId]?.isOpen ?? true, loaded: true },
      }))
    } catch (requestError) {
      setCustomerTrackingErrors((current) => ({ ...current, [orderId]: mapCheckoutError(requestError) }))
      setCustomerTrackingPanels((current) => ({
        ...current,
        [orderId]: { ...current[orderId], isOpen: current[orderId]?.isOpen ?? true, loaded: false },
      }))
    } finally {
      setCustomerTrackingLoadingId((current) => current === orderId ? '' : current)
    }
  }

  const toggleCustomerTracking = (order) => {
    const orderId = String(order.id)
    const tracking = customerTrackingPanels[orderId]
    if (tracking?.isOpen) {
      setCustomerTrackingPanels((current) => ({ ...current, [orderId]: { ...current[orderId], isOpen: false } }))
      return
    }
    setCustomerTrackingPanels((current) => ({
      ...current,
      [orderId]: { ...current[orderId], isOpen: true },
    }))
    if (!tracking?.loaded && customerTrackingLoadingId !== orderId) void loadCustomerTracking(order)
  }

  const refreshAdminTracking = async (order) => {
    setAdminTrackingLoadingId(String(order.id))
    setCmsError('')
    setCmsNotice('')
    try {
      const result = await requestJSON(`/api/admin/orders/${order.id}/tracking/refresh`, {
        method: 'POST',
        body: '{}',
      })
      setAdminOrders((current) => current.map((item) => item.id === order.id ? {
        ...item,
        shippingStatus: result.tracking.currentStatus,
        shippingStatusUpdatedAt: result.tracking.updatedAt,
        shippingLastCheckedAt: result.shippingLastCheckedAt,
        shippingError: result.shippingError,
        trackingEvents: result.tracking.events,
      } : item))
      setCmsNotice(result.refreshed ? 'Riwayat pengiriman diperbarui.' : 'Data terakhir tetap tersedia; Biteship belum dapat dihubungi.')
    } catch (requestError) {
      setCmsError(mapCheckoutError(requestError))
    } finally {
      setAdminTrackingLoadingId((current) => current === String(order.id) ? '' : current)
    }
  }

  const addProductToBag = (product, size) => {
    const available = getAvailabilityLimit(product.stockBySize?.[size])
    if (available <= 0) {
      setError('This size is currently out of stock.')
      return false
    }
    setBag((current) => {
      const existing = current.find((item) => item.id === product.id && item.size === size)
      if (existing) {
        if (existing.quantity >= available) return current
        return current.map((item) => item.id === product.id && item.size === size ? { ...item, quantity: item.quantity + 1 } : item)
      }
      return [...current, { id: product.id, name: product.name, price: product.price, size, quantity: 1 }]
    })
    return true
  }

  const handleAddToBag = () => {
    if (!selectedProduct || !selectedSize || !selectedProduct.sizes.includes(selectedSize)) {
      setError('Please select an available size before adding to bag.')
      return
    }

    if (addProductToBag(selectedProduct, selectedSize)) {
      setCartOpen(true)
      setError('')
    }
  }

  const handleQuickAdd = (product) => {
    setQuickAddProduct(product)
    setQuickAddSize('')
  }

  const addQuickAddProductToBag = () => {
    if (!quickAddProduct || !quickAddSize) return
    if (addProductToBag(quickAddProduct, quickAddSize)) {
      setQuickAddProduct(null)
      setQuickAddSize('')
      setCartOpen(true)
    }
  }


  const advanceCheckout = () => {
    const synchronizedForm = syncCheckoutFormFromDom()
    if (checkoutStep === 0) {
      const errors = getCheckoutShippingValidationErrors(synchronizedForm)
      const contactFields = ['contactName', 'contactEmail', 'contactPhone']
      const invalidFields = contactFields.filter((field) => errors[field])
      if (invalidFields.length) {
        setCheckoutMissingFields(invalidFields)
        return
      }
      setCheckoutMissingFields([])
    } else if (checkoutStep === 1) {
      const errors = getCheckoutShippingValidationErrors(synchronizedForm)
      const invalidFields = Object.keys(errors)
      setCheckoutMissingFields(invalidFields)
      if (invalidFields.length) {
        return
      }
      if (shippingRatesLoading || !selectedShippingRate || shippingRatesError) {
        return
      }
    }
    setCheckoutError('')
    setCheckoutMissingFields([])
    setCheckoutStep((step) => Math.min(step + 1, 2))
  }

  const handlePlaceOrder = async () => {
    const synchronizedForm = syncCheckoutFormFromDom()
    if (bag.length === 0) {
      setCheckoutError('Bag Anda masih kosong.')
      return
    }
    if (!selectedShippingRate) {
      setCheckoutError(shippingRatesError || 'Pilih layanan pengiriman yang tersedia untuk melanjutkan.')
      return
    }
    setCheckoutBusy(true)
    setCheckoutError('')
    setCheckoutMissingFields([])
    try {
      const requestFingerprint = JSON.stringify({
        items: bag.map(({ id, size, quantity }) => ({ id, size, quantity })),
        address: getCheckoutAddress(synchronizedForm),
        shippingRateId: selectedShippingRate.id,
        shippingRatePrice: selectedShippingRate.carrierPrice,
        shippingPrice: selectedShippingRate.price,
        paymentMethod: 'midtrans',
      })
      if (checkoutIdempotencyRef.current.fingerprint !== requestFingerprint) {
        checkoutIdempotencyRef.current = {
          key: globalThis.crypto?.randomUUID?.()
            || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
              const random = Math.floor(Math.random() * 16)
              const value = character === 'x' ? random : (random & 0x3) | 0x8
              return value.toString(16)
            }),
          fingerprint: requestFingerprint,
        }
        orderStatusTokenRef.current = Array.from(
          globalThis.crypto.getRandomValues(new Uint8Array(32)),
          (byte) => byte.toString(16).padStart(2, '0'),
        ).join('')
      }
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': checkoutIdempotencyRef.current.key,
        },
        body: JSON.stringify({
          items: bag.map(({ id, size, quantity }) => ({ id, size, quantity })),
          address: getCheckoutAddress(synchronizedForm),
          shippingRateId: selectedShippingRate.id,
          shippingRatePrice: selectedShippingRate.carrierPrice,
          shippingPrice: selectedShippingRate.price,
          paymentMethod: 'midtrans',
          orderStatusToken: orderStatusTokenRef.current,
        }),
      })
      const result = await response.json()
      if (!response.ok) {
        if (Array.isArray(result.missingFields)) setCheckoutMissingFields(result.missingFields)
        throw Object.assign(new Error(result.error || 'Pesanan belum dapat dibuat.'), {
          status: response.status,
          data: result,
        })
      }
      if (result.payment?.mode === 'midtrans') {
        if (typeof result.payment.redirect_url !== 'string') {
          throw new Error('Midtrans did not provide a payment redirect URL.')
        }
        const confirmation = {
          orderNumber: result.order.orderNumber,
          items: bag.map((item) => ({ ...item })),
          subtotal,
          shipping: selectedShippingRate.price,
          total: subtotal + selectedShippingRate.price,
        }
        window.sessionStorage.setItem(ORDER_CONFIRMATION_KEY, JSON.stringify(confirmation))
        setOrderConfirmation(confirmation)
        rememberGuestOrderContact(synchronizedForm)
        window.location.href = result.payment.redirect_url
        return
      }
      setOrderNumber(result.order.orderNumber)
      rememberGuestOrderContact(synchronizedForm)
      setCompletedOrder({
        ...result.order,
        items: bag.map((item) => ({ ...item })),
        itemCount: bag.reduce((count, item) => count + item.quantity, 0),
      })
      setShowSuccess(true)
      setBag([])
      checkoutIdempotencyRef.current = { key: '', fingerprint: '' }
    } catch (requestError) {
      setCheckoutError(mapCheckoutError(requestError))
    } finally {
      setCheckoutBusy(false)
    }
  }

  const editProduct = (product) => {
    setEditingProductId(product.id)
    setProductPackageErrors({})
    setProductDraft({
      name: product.name,
      price: String(product.price),
      category: product.category,
      color: product.color,
      material: product.material,
      audience: product.audience,
      sizes: product.sizes.join(', '),
      gallery: product.gallery.join('\n'),
      description: product.description || '',
      weightGrams: String(product.weightGrams || ''),
      lengthCm: String(product.lengthCm || ''),
      widthCm: String(product.widthCm || ''),
      heightCm: String(product.heightCm || ''),
      isFeatured: product.isFeatured,
    })
    setCmsError('')
    setCmsNotice('')
  }

  const resetProductDraft = () => {
    setEditingProductId(null)
    setProductPackageErrors({})
    setProductDraft({ name: '', price: '', category: 'Outerwear', color: '', material: '', audience: 'women', sizes: 'XS, S, M, L', gallery: '', description: '', weightGrams: '', lengthCm: '', widthCm: '', heightCm: '', isFeatured: false })
  }

  const saveProduct = async (event) => {
    event.preventDefault()
    const packageErrors = Object.fromEntries([
      ['weightGrams', 'Package weight (grams)'],
      ['lengthCm', 'Package length (cm)'],
      ['widthCm', 'Package width (cm)'],
      ['heightCm', 'Package height (cm)'],
    ].flatMap(([field, label]) => {
      const value = Number(productDraft[field])
      const maximum = field === 'weightGrams' ? 1000000 : 500
      return Number.isSafeInteger(value) && value >= 0 && value <= maximum
        ? []
        : [[field, `${label} must be a whole number from 0 to ${maximum}.`]]
    }))
    setProductPackageErrors(packageErrors)
    if (Object.keys(packageErrors).length) return
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    const payload = {
      ...productDraft,
      price: Number(productDraft.price),
      weightGrams: Number(productDraft.weightGrams),
      lengthCm: Number(productDraft.lengthCm),
      widthCm: Number(productDraft.widthCm),
      heightCm: Number(productDraft.heightCm),
      sizes: productDraft.sizes.split(',').map((size) => size.trim()).filter(Boolean),
      gallery: productDraft.gallery.split(/\r?\n/).map((image) => image.trim()).filter(Boolean),
    }
    try {
      const result = await requestJSON(editingProductId ? `/api/admin/products/${editingProductId}` : '/api/admin/products', {
        method: editingProductId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      })
      setAdminProducts((current) => editingProductId
        ? current.map((product) => product.id === editingProductId ? result.product : product)
        : [result.product, ...current])
      const { products } = await requestJSON('/api/products')
      setProductCatalog(products)
      setCmsNotice(editingProductId ? 'Product changes saved.' : 'Product added to the storefront.')
      resetProductDraft()
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const toggleProductActive = async (product) => {
    setCmsError('')
    try {
      const { product: updatedProduct } = await requestJSON(`/api/admin/products/${product.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !product.isActive }),
      })
      setAdminProducts((current) => current.map((item) => item.id === product.id ? updatedProduct : item))
      const { products } = await requestJSON('/api/products')
      setProductCatalog(products)
    } catch (requestError) {
      setCmsError(requestError.message)
    }
  }

  const deleteProduct = async (product) => {
    if (!window.confirm(`Permanently delete "${product.name}"? This cannot be undone.`)) return
    setCmsError('')
    setCmsNotice('')
    try {
      await requestJSON(`/api/admin/products/${product.id}`, { method: 'DELETE' })
      setAdminProducts((current) => current.filter((item) => item.id !== product.id))
      const { products } = await requestJSON('/api/products')
      setProductCatalog(products)
      setCmsNotice(`Product "${product.name}" deleted.`)
      if (editingProductId === product.id) resetProductDraft()
    } catch (requestError) {
      setCmsError(requestError.message)
    }
  }

  const editArticle = (article) => {
    setEditingArticleId(article.id)
    setArticleDraft({ category: article.category, title: article.title, image: article.image, alt: article.alt, excerpt: article.excerpt, body: article.body, status: article.status })
    setCmsError('')
    setCmsNotice('')
  }

  const resetArticleDraft = () => {
    setEditingArticleId(null)
    setArticleDraft({ category: '', title: '', image: '', alt: '', excerpt: '', body: '', status: 'draft' })
  }

  const saveArticle = async (event) => {
    event.preventDefault()
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const result = await requestJSON(editingArticleId ? `/api/admin/articles/${editingArticleId}` : '/api/admin/articles', {
        method: editingArticleId ? 'PATCH' : 'POST',
        body: JSON.stringify(articleDraft),
      })
      setAdminArticles((current) => editingArticleId
        ? current.map((article) => article.id === editingArticleId ? result.article : article)
        : [result.article, ...current])
      const { articles: publishedArticles } = await requestJSON('/api/journal')
      setArticles(publishedArticles)
      setCmsNotice(editingArticleId ? 'Article changes saved.' : 'Article saved.')
      resetArticleDraft()
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const deleteArticle = async (article) => {
    if (!window.confirm(`Permanently delete "${article.title}"? This cannot be undone.`)) return
    setCmsError('')
    setCmsNotice('')
    try {
      await requestJSON(`/api/admin/articles/${article.id}`, { method: 'DELETE' })
      setAdminArticles((current) => current.filter((item) => item.id !== article.id))
      const { articles: publishedArticles } = await requestJSON('/api/journal')
      setArticles(publishedArticles)
      setCmsNotice(`Article "${article.title}" deleted.`)
      if (editingArticleId === article.id) resetArticleDraft()
    } catch (requestError) {
      setCmsError(requestError.message)
    }
  }

  const saveContactDetails = async (event) => {
    event.preventDefault()
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const { contact } = await requestJSON('/api/admin/settings/contact', {
        method: 'PATCH',
        body: JSON.stringify(contactDraft),
      })
      setContactDetails(contact)
      setContactDraft(contact)
      setCmsNotice('Footer contact details saved.')
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const updateOrderStatus = async (orderId, fulfillmentStatus) => {
    setCmsError('')
    try {
      await requestJSON(`/api/admin/orders/${orderId}`, {
        method: 'PATCH',
        body: JSON.stringify({ fulfillmentStatus }),
      })
      setAdminOrders((current) => current.map((order) => order.id === orderId ? { ...order, fulfillmentStatus } : order))
      setCmsNotice(`Order status updated to ${fulfillmentStatus}.`)
    } catch (requestError) {
      setCmsError(requestError.message)
    }
  }

  const refreshCms = async () => {
    setCmsLoading(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const [{ products }, { articles: cmsArticles }, { orders }] = await Promise.all([
        requestJSON('/api/admin/products'),
        requestJSON('/api/admin/articles'),
        requestJSON('/api/admin/orders'),
      ])
      setAdminProducts(products)
      setAdminArticles(cmsArticles)
      setAdminOrders(orders)
      setCmsNotice('CMS data refreshed.')
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsLoading(false)
    }
  }

  const viewOrderFromAudit = (group) => {
    const order = adminOrders.find((item) => (
      String(item.id) === String(group.orderId) || item.orderNumber === group.orderNumber
    ))
    setAdminOrderQuery(group.orderNumber || order?.orderNumber || '')
    setAdminOrderStatusFilter('all')
    setExpandedOrderId(order?.id || null)
    setAdminTab('orders')
    window.requestAnimationFrame(() => {
      adminOrdersRef.current?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      })
    })
  }

  const saveInventory = async (product) => {
    const draft = inventoryDraft[product.id] || product.stockBySize
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const stockBySize = Object.fromEntries(product.sizes.map((size) => [size, Number(draft[size] ?? 0)]))
      const { product: updatedProduct } = await requestJSON(`/api/admin/products/${product.id}/inventory`, {
        method: 'PATCH',
        body: JSON.stringify({ stockBySize, expectedStockBySize: product.stockBySize }),
      })
      setAdminProducts((current) => current.map((item) => item.id === product.id ? updatedProduct : item))
      setInventoryDraft((current) => ({ ...current, [product.id]: updatedProduct.stockBySize }))
      setCmsNotice(`Stock updated for ${product.name}.`)
      const { products } = await requestJSON('/api/products')
      setProductCatalog(products)
    } catch (requestError) {
      if (requestError.status === 409 && requestError.data?.currentStockBySize) {
        setInventoryDraft((current) => ({ ...current, [product.id]: requestError.data.currentStockBySize }))
        setAdminProducts((current) => current.map((item) => item.id === product.id
          ? { ...item, stockBySize: requestError.data.currentStockBySize }
          : item))
      }
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const adjustInventory = async (product, size, delta) => {
    const expectedStockBySize = { ...product.stockBySize }
    const nextQuantity = (expectedStockBySize[size] || 0) + delta
    if (nextQuantity < 0 || nextQuantity > 100000) return
    const stockBySize = { ...expectedStockBySize, [size]: nextQuantity }
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const { product: updatedProduct } = await requestJSON(`/api/admin/products/${product.id}/inventory`, {
        method: 'PATCH',
        body: JSON.stringify({ stockBySize, expectedStockBySize }),
      })
      setAdminProducts((current) => current.map((item) => item.id === product.id ? updatedProduct : item))
      setInventoryDraft((current) => ({ ...current, [product.id]: updatedProduct.stockBySize }))
      setCmsNotice(`Stock updated for ${product.name}, size ${size}.`)
      const { products } = await requestJSON('/api/products')
      setProductCatalog(products)
    } catch (requestError) {
      if (requestError.status === 409 && requestError.data?.currentStockBySize) {
        setAdminProducts((current) => current.map((item) => item.id === product.id
          ? { ...item, stockBySize: requestError.data.currentStockBySize }
          : item))
        setInventoryDraft((current) => ({ ...current, [product.id]: requestError.data.currentStockBySize }))
      }
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const saveShipment = async (order) => {
    const draft = shipmentDraft[order.id] || {
      carrier: order.shippingCarrier || '',
      trackingNumber: order.trackingNumber || '',
      trackingUrl: order.trackingUrl || '',
    }
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const result = await requestJSON(`/api/admin/orders/${order.id}/shipment`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      })
      setAdminOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, ...result }
        : item))
      setShipmentDraft((current) => ({ ...current, [order.id]: draft }))
      setCmsNotice(`Shipment details saved for ${order.orderNumber}.`)
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const copyTrackingNumber = async (trackingNumber) => {
    try {
      await navigator.clipboard.writeText(trackingNumber)
      setCmsNotice('Tracking number copied.')
      setCmsError('')
    } catch {
      setCmsError('Unable to access the clipboard in this browser.')
    }
  }

  const retryShipment = async (order) => {
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const { shipment } = await requestJSON(`/api/admin/orders/${order.id}/shipment/retry`, {
        method: 'POST',
        body: '{}',
      })
      setAdminOrders((current) => current.map((item) => item.id === order.id ? { ...item, ...shipment } : item))
      setCmsNotice(`Shipment details are ready for ${order.orderNumber}.`)
    } catch (requestError) {
      setAdminOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, shippingError: requestError.message }
        : item))
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const resendShipmentEmail = async (order) => {
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const result = await requestJSON(`/api/admin/orders/${order.id}/shipment/resend-email`, {
        method: 'POST',
        body: '{}',
      })
      setAdminOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, shipmentEmailSentAt: result.shipmentEmailSentAt }
        : item))
      setCmsNotice(`Shipment email sent for ${order.orderNumber}.`)
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const cancelUnpaidOrder = async (order) => {
    if (!window.confirm(`Cancel unpaid order ${order.orderNumber}? Its reserved stock will be restored once.`)) return
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      await requestJSON(`/api/admin/orders/${order.id}/cancel`, {
        method: 'POST',
        body: '{}',
      })
      await refreshCms()
      setAdminOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, paymentStatus: 'cancelled', fulfillmentStatus: 'cancelled' }
        : item))
      setCmsNotice(`Order ${order.orderNumber} was cancelled and its reservation released.`)
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const cancelPaidOrder = async (order) => {
    const reason = window.prompt(`Alasan pembatalan pesanan ${order.orderNumber} (5–200 karakter):`)
    if (reason === null) return
    const normalizedReason = reason.trim()
    if (normalizedReason.length < 5 || normalizedReason.length > 200) {
      setCmsError('Alasan pembatalan wajib diisi, 5 sampai 200 karakter.')
      return
    }
    if (!window.confirm(`Batalkan pesanan ${order.orderNumber}? Resi akan dibatalkan terlebih dahulu bila tersedia. Pengembalian dana tidak otomatis dan harus diproses manual di dashboard Midtrans.`)) return

    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const result = await requestJSON(`/api/admin/orders/${order.id}/cancel-paid`, {
        method: 'POST',
        body: JSON.stringify({ reason: normalizedReason }),
      })
      setAdminOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, ...result, canCancelPaid: false }
        : item))
      setCmsNotice(`Pesanan ${order.orderNumber} dibatalkan. Pengembalian dana perlu diproses manual di Midtrans.`)
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const markShipmentManually = async (order) => {
    const draft = shipmentDraft[order.id] || {
      carrier: order.shippingCarrier || '',
      trackingNumber: order.trackingNumber || '',
      trackingUrl: order.trackingUrl || '',
    }
    let parsedTrackingUrl
    try {
      parsedTrackingUrl = new URL(draft.trackingUrl)
    } catch {
      parsedTrackingUrl = null
    }
    if (!draft.carrier.trim() || draft.carrier.trim().length > 80
      || !draft.trackingNumber.trim() || draft.trackingNumber.trim().length > 120
      || parsedTrackingUrl?.protocol !== 'https:' || parsedTrackingUrl.username || parsedTrackingUrl.password) {
      setCmsError('Enter a carrier (max 80 characters), tracking number (max 120 characters), and valid HTTPS tracking URL.')
      return
    }
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const shipment = await requestJSON(`/api/admin/orders/${order.id}/shipment`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      })
      let nextStatus = order.fulfillmentStatus
      if (nextStatus === 'processing') {
        await requestJSON(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ fulfillmentStatus: 'packed' }),
        })
        nextStatus = 'packed'
      }
      if (nextStatus === 'packed') {
        await requestJSON(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ fulfillmentStatus: 'shipped' }),
        })
        nextStatus = 'shipped'
      }
      setAdminOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, ...shipment, fulfillmentStatus: nextStatus }
        : item))
      setShipmentDraft((current) => ({ ...current, [order.id]: draft }))
      setCmsNotice(`Manual shipment saved for ${order.orderNumber}.`)
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const downloadReadyToShipCsv = () => {
    const orders = adminOrders.filter((order) => getAdminOrderCategory(order) === 'to_ship')
    const quoteCsv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`
    const rows = [
      ['Order number', 'Recipient', 'Phone', 'Full address', 'Weight (g)', 'Service'],
      ...orders.map((order) => [
        order.orderNumber,
        order.shippingAddress.name,
        order.shippingAddress.phone,
        [
          order.shippingAddress.address,
          order.shippingAddress.district,
          order.shippingAddress.city,
          order.shippingAddress.province,
          order.shippingAddress.postalCode,
          order.shippingAddress.country,
        ].filter(Boolean).join(', '),
        order.items.reduce((weight, item) => weight + (item.weightGrams || 0) * item.quantity, 0),
        [order.shippingCarrier, order.shippingService || order.shippingMethod].filter(Boolean).join(' · '),
      ]),
    ]
    const csv = rows.map((row) => row.map(quoteCsv).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'aureve-orders-to-ship.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const expireReservations = async () => {
    setCmsSaving(true)
    setCmsError('')
    setCmsNotice('')
    try {
      const { cancelledCount } = await requestJSON('/api/admin/orders/expire-reservations', { method: 'POST', body: '{}' })
      await refreshCms()
      setCmsNotice(`${cancelledCount} expired reservation${cancelledCount === 1 ? '' : 's'} cancelled.`)
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setCmsSaving(false)
    }
  }

  const setProductValue = (field, value) => {
    setProductDraft((draft) => ({ ...draft, [field]: value }))
    setProductPackageErrors((errors) => ({ ...errors, [field]: '' }))
  }
  const setArticleValue = (field, value) => setArticleDraft((draft) => ({ ...draft, [field]: value }))

  const uploadCmsImages = async (files) => {
    const formData = new FormData()
    files.forEach((file) => formData.append('images', file))
    const response = await fetch('/api/admin/uploads', { method: 'POST', body: formData })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Unable to upload image.')
    return result.images.map((image) => image.url)
  }

  const handleProductImageChange = async (event) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return
    const existingImages = productDraft.gallery.split(/\r?\n/).map((image) => image.trim()).filter(Boolean)
    if (existingImages.length + files.length > 5) {
      setCmsError('Products can have up to 5 images.')
      return
    }

    setImageUploadBusy(true)
    setCmsError('')
    try {
      const uploadedImages = await uploadCmsImages(files)
      setProductDraft((draft) => ({ ...draft, gallery: [...draft.gallery.split(/\r?\n/).map((image) => image.trim()).filter(Boolean), ...uploadedImages].join('\n') }))
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setImageUploadBusy(false)
    }
  }

  const handleArticleImageChange = async (event) => {
    const [file] = Array.from(event.target.files || [])
    event.target.value = ''
    if (!file) return

    setImageUploadBusy(true)
    setCmsError('')
    try {
      const [image] = await uploadCmsImages([file])
      setArticleValue('image', image)
    } catch (requestError) {
      setCmsError(requestError.message)
    } finally {
      setImageUploadBusy(false)
    }
  }

  const renderView = () => {
    if (currentView === 'order-status') {
      const statusLabel = !paymentOrderStatus
        ? paymentOrderStatusLoading ? 'Memeriksa pembayaran' : 'Status pesanan tidak tersedia'
        : paymentOrderStatus.paymentStatus === 'paid'
        ? 'Pembayaran diterima'
        : formatCustomerPaymentStatus(paymentOrderStatus.paymentStatus)
      return (
        <motion.div key="order-status" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-2xl px-4 pb-20 pt-36 text-center">
            <p className="nav-label text-[#8A8A86]">Status pembayaran</p>
            <h1 className="mt-3 font-display text-5xl">{statusLabel}</h1>
            {paymentOrderStatusLoading && <p className="mt-5 text-sm text-[#686864]">Pesanan sedang diperiksa…</p>}
            {paymentOrderStatusError && <p role="alert" className="mt-5 text-sm text-[#8A4038]">{mapCheckoutError(new Error(paymentOrderStatusError))}</p>}
            {paymentOrderStatus && !paymentOrderStatusLoading && (
              <div className="mt-6 border-y border-[#D8D8D4] py-5 text-sm">
                <p>Nomor pesanan · {paymentOrderStatus.orderNumber}</p>
                <p className="mt-2 text-[#686864]">Total · {formatPrice(paymentOrderStatus.total, paymentOrderStatus.currencyCode)}</p>
                {paymentOrderStatus.paymentStatus === 'paid'
                  && orderConfirmation?.orderNumber === paymentOrderStatus.orderNumber && (
                    <div className="mt-5 border-t border-[#D8D8D4] pt-4 text-left">
                      <p className="nav-label text-[#686864]">Ringkasan pesanan</p>
                      <div className="mt-2 divide-y divide-[#D8D8D4]">
                        {orderConfirmation.items.map((item, index) => (
                          <div key={`${item.id}-${item.size}-${index}`} className="flex justify-between gap-4 py-3">
                            <span>{item.name} · {item.size} · {item.quantity} pcs</span>
                            <span>{formatPrice(item.price * item.quantity, paymentOrderStatus.currencyCode)}</span>
                          </div>
                        ))}
                      </div>
                      <p className="mt-3 border-t border-[#D8D8D4] pt-3 text-[#686864]">
                        Berikutnya: cek email untuk pembaruan pembayaran. Informasi resi tersedia setelah pesanan diserahkan kepada kurir.
                      </p>
                    </div>
                  )}
                {paymentOrderStatus.paymentStatus === 'paid' && (
                  <p className="mt-4 text-[#686864]">Simpan nomor pesanan ini untuk memudahkan Anda saat menghubungi kami.</p>
                )}
              </div>
            )}
            {paymentOrderStatus?.paymentStatus === 'paid'
              && guestOrderContact
              && user?.role !== 'customer'
              && !guestAccountOfferDismissed && (
                <div className="mt-6 border border-[#D8D8D4] bg-[#F7F7F5] p-5 text-left">
                  <p className="font-display text-2xl">Simpan detail pesanan Anda</p>
                  <p className="mt-2 text-sm text-[#686864]">Buat akun dengan email yang sama untuk melihat riwayat pesanan. Pilihan ini dapat dilewati.</p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    <button type="button" className="border border-black bg-black px-4 py-3 text-[10px] uppercase tracking-[0.18em] text-white" onClick={openGuestAccountRegistration}>
                      Buat akun
                    </button>
                    <button type="button" className="border border-[#D8D8D4] bg-white px-4 py-3 text-[10px] uppercase tracking-[0.18em] text-[#686864]" onClick={dismissGuestAccountOffer}>
                      Nanti saja
                    </button>
                  </div>
                </div>
              )}
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              {(paymentOrderStatus?.paymentStatus === 'pending' || paymentOrderStatusError) && (
                <button type="button" disabled={paymentOrderStatusLoading} className="border border-black bg-black px-6 py-4 text-[10px] uppercase tracking-[0.24em] text-white disabled:opacity-50" onClick={refreshPaymentOrderStatus}>
                  Periksa kembali
                </button>
              )}
              <button type="button" className="border border-[#D8D8D4] px-6 py-4 text-[10px] uppercase tracking-[0.24em]" onClick={() => setCurrentView('home')}>
                Lihat koleksi
              </button>
            </div>
          </section>
        </motion.div>
      )
    }

    if (currentView === 'favorites') {
      if (user?.role !== 'customer') {
        return (
          <section className="mx-auto max-w-2xl px-4 pb-20 pt-36 text-center">
            <p className="nav-label text-[#8A8A86]">Your account</p>
            <h1 className="mt-3 font-display text-5xl">Sign in to view your favorites</h1>
            <button type="button" className="mt-6 border border-black bg-black px-6 py-4 text-[10px] uppercase tracking-[0.24em] text-white" onClick={() => { setAuthMode('login'); setAuthOpen(true); }}>
              Sign in
            </button>
          </section>
        )
      }
      const favoriteProducts = productCatalog.filter((product) => wishlist.includes(product.id))
      return (
        <motion.div key="favorites" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-[1100px] px-4 pb-20 pt-28 md:px-8">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#D8D8D4] pb-6">
              <div>
                <p className="nav-label text-[#8A8A86]">Account · {user.email}</p>
                <h1 className="font-display text-6xl md:text-7xl">Favorites</h1>
              </div>
              <div className="flex gap-3">
                <button type="button" className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.24em]" onClick={() => setCurrentView('orders')}>Order history</button>
                <button type="button" className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.24em]" onClick={() => setCurrentView('home')}>Continue shopping</button>
              </div>
            </div>
            {wishlistError && <p role="alert" className="mb-6 text-sm text-[#B3261E]">{wishlistError}</p>}
            {favoriteProducts.length === 0 ? (
              <div className="border-y border-[#D8D8D4] py-16 text-center">
                <p className="font-display text-4xl">No favorites yet</p>
                <p className="mt-2 text-sm text-[#8A8A86]">Products you save will appear here.</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                {favoriteProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    isSaved
                    onToggleSaved={() => handleToggleFavorite(product.id)}
                    onClick={() => openProduct(product)}
                    onQuickAdd={() => handleQuickAdd(product)}
                  />
                ))}
              </div>
            )}
          </section>
        </motion.div>
      )
    }

    if (currentView === 'orders') {
      if (!user) {
        return (
          <section className="mx-auto max-w-2xl px-4 pb-20 pt-36 text-center">
            <p className="nav-label text-[#8A8A86]">Akun Anda</p>
            <h1 className="mt-3 font-display text-5xl">Masuk untuk melihat pesanan</h1>
            <button type="button" className="mt-6 border border-black bg-black px-6 py-4 text-[10px] uppercase tracking-[0.24em] text-white" onClick={() => { setAuthMode('login'); setAuthOpen(true); }}>
              Masuk
            </button>
          </section>
        )
      }

      return (
        <motion.div key="orders" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-[1100px] px-4 pb-20 pt-28 md:px-8">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#D8D8D4] pb-6">
              <div>
                <p className="nav-label text-[#8A8A86]">Akun · {user.email}</p>
                <h1 className="font-display text-6xl md:text-7xl">Riwayat pesanan</h1>
              </div>
              <button type="button" className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.24em]" onClick={() => setCurrentView('home')}>
                Lihat koleksi
              </button>
            </div>

            {orderHistoryLoading ? (
              <div aria-label="Memuat riwayat pesanan" aria-busy="true" className="space-y-4">
                {[0, 1].map((item) => (
                  <div key={item} className="border border-[#D8D8D4] bg-white p-5 motion-safe:animate-pulse">
                    <div className="h-5 w-40 bg-[#E8E7E2]" />
                    <div className="mt-4 h-10 border-l border-[#D8D8D4] pl-4">
                      <div className="h-3 w-48 bg-[#E8E7E2]" />
                      <div className="mt-2 h-3 w-64 max-w-full bg-[#E8E7E2]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : orderHistoryError ? (
              <p role="alert" className="border border-[#8A4038]/30 bg-white px-4 py-3 text-sm text-[#8A4038]">{orderHistoryError}</p>
            ) : customerOrders.length === 0 ? (
              <div className="border-y border-[#D8D8D4] bg-white px-5 py-16 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center border border-[#D8D8D4] bg-[#F7F7F5]">
                  <PackageCheck aria-hidden="true" className="h-5 w-5 text-[#686864]" />
                </div>
                <p className="mt-5 font-display text-4xl">Belum ada pesanan</p>
                <p className="mt-2 text-sm text-[#686864]">Pesanan dan perkembangan pengiriman akan muncul di sini.</p>
                <button type="button" className="mt-6 border border-black bg-black px-6 py-4 text-[10px] uppercase tracking-[0.24em] text-white" onClick={() => openCollection()}>
                  Lihat koleksi
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#D8D8D4]">
                {customerOrders.map((order) => {
                  const statusJourney = getCustomerStatusSteps(order)
                  const paymentLabel = formatCustomerPaymentStatus(order.paymentStatus)
                  const carrierLabel = order.shippingCarrier
                    || (order.shippingMethod === 'express' ? 'Ekspres' : 'Standar')
                  const isCopied = copiedCustomerTrackingId === String(order.id)
                  const copyFailed = customerTrackingCopyError === String(order.id)
                  const trackingPanel = customerTrackingPanels[String(order.id)]
                  const trackingError = customerTrackingErrors[String(order.id)]
                  return (
                    <article key={order.id} className="py-7">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium">{order.orderNumber}</p>
                          <p className="mt-1 text-xs text-[#686864]">
                            {new Date(order.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
                            {' · '}
                            {order.items.reduce((count, item) => count + item.quantity, 0)} item
                          </p>
                        </div>
                        <p className="font-medium">{formatPrice(order.total, order.currencyCode)}</p>
                      </div>
                      <div className="mt-5 grid gap-4 border-y border-[#D8D8D4] py-4 text-sm sm:grid-cols-2">
                        <div>
                          <p className="nav-label text-[#8A8A86]">Pembayaran</p>
                          <p className="mt-1" style={{ color: order.paymentStatus === 'paid' ? CUSTOMER_STATUS_COLORS.success : CUSTOMER_STATUS_COLORS.active }}>
                            {paymentLabel}
                          </p>
                        </div>
                        <div>
                          <p className="nav-label text-[#8A8A86]">Layanan pengiriman</p>
                          <p className="mt-1">{carrierLabel}{order.shippingService ? ` · ${order.shippingService}` : ''}</p>
                        </div>
                      </div>
                      <div className="mt-5">
                        <p className="nav-label mb-4 text-[#8A8A86]">Perjalanan pesanan</p>
                        {statusJourney.message && (
                          <p
                            className="mb-4 text-sm"
                            style={{
                              color: statusJourney.status === 'cancelled' || statusJourney.status === 'payment_failed'
                                ? CUSTOMER_STATUS_COLORS.danger
                                : statusJourney.status === 'returned'
                                  ? CUSTOMER_STATUS_COLORS.warning
                                  : CUSTOMER_STATUS_COLORS.completed,
                            }}
                          >
                            {statusJourney.message}
                          </p>
                        )}
                        {statusJourney.steps.length > 0 && (
                          <ol className="ml-1 space-y-3 border-l border-[#D8D8D4] pl-5">
                            {statusJourney.steps.map((step) => {
                              const color = step.id === 'cancelled'
                                ? CUSTOMER_STATUS_COLORS.danger
                                : CUSTOMER_STATUS_COLORS[step.state]
                              return (
                                <li key={step.id} className="relative flex items-center gap-3 text-sm">
                                  <span
                                    aria-hidden="true"
                                    className="absolute -left-[25px] h-2.5 w-2.5 border"
                                    style={{
                                      borderColor: color,
                                      backgroundColor: step.state === 'upcoming' ? '#F7F7F5' : color,
                                    }}
                                  />
                                  <span style={{ color }}>{step.label}</span>
                                  {step.state === 'active' && step.id !== 'cancelled' && (
                                    <span className="nav-label text-[#686864]">Tahap saat ini</span>
                                  )}
                                </li>
                              )
                            })}
                          </ol>
                        )}
                      </div>
                      {(order.trackingNumber || order.shippingStatusUpdatedAt) && (
                        <div className="mt-5 border border-[#D8D8D4] bg-[#F7F7F5] p-4">
                          {order.trackingNumber && (
                            <>
                              <p className="nav-label text-[#8A8A86]">Nomor resi · {carrierLabel}</p>
                              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                                <span className="break-all text-sm font-medium">{order.trackingNumber}</span>
                                <button
                                  type="button"
                                  className="text-xs underline underline-offset-4 focus-ring"
                                  onClick={() => copyCustomerTrackingNumber(order)}
                                >
                                  {isCopied ? 'Tersalin' : 'Salin'}
                                </button>
                                <button
                                  type="button"
                                  aria-expanded={Boolean(trackingPanel?.isOpen)}
                                  aria-controls={`tracking-panel-${order.id}`}
                                  className="text-xs underline underline-offset-4 focus-ring"
                                  onClick={() => toggleCustomerTracking(order)}
                                >
                                  {trackingPanel?.isOpen ? 'Tutup pelacakan' : 'Lacak paket'}
                                </button>
                              </div>
                              {isCopied && <p role="status" className="mt-2 text-xs text-[#596B3D]">Nomor resi tersalin.</p>}
                              {copyFailed && <p role="status" className="mt-2 text-xs text-[#8A4038]">Nomor resi belum dapat disalin. Silakan salin secara manual.</p>}
                            </>
                          )}
                          {!trackingPanel?.isOpen && order.shippingStatusUpdatedAt && (
                            <p className={`${order.trackingNumber ? 'mt-3' : ''} text-xs text-[#686864]`}>
                              Status terakhir diperbarui · {formatCustomerStatusTime(order.shippingStatusUpdatedAt)}
                            </p>
                          )}
                          <AnimatePresence initial={false}>
                            {trackingPanel?.isOpen && (
                              <motion.section
                                id={`tracking-panel-${order.id}`}
                                aria-label={`Perjalanan paket ${order.orderNumber}`}
                                initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                transition={{ duration: reduceMotion ? 0 : 0.2 }}
                                className="mt-4 overflow-hidden border-t border-[#D8D8D4] pt-4"
                              >
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                  <div>
                                    <p className="nav-label text-[#686864]">Status saat ini</p>
                                    <p className="mt-1 text-sm font-medium">{formatTrackingStatus(trackingPanel.currentStatus || order.shippingStatus)}</p>
                                    {(trackingPanel.updatedAt || order.shippingStatusUpdatedAt) && (
                                      <p className="mt-1 text-xs text-[#686864]">
                                        Diperbarui · {formatTrackingTime(trackingPanel.updatedAt || order.shippingStatusUpdatedAt)}
                                      </p>
                                    )}
                                  </div>
                                  {trackingPanel.estimatedDelivery && (
                                    <p className="text-xs text-[#686864]">
                                      Estimasi · {formatTrackingEstimate(trackingPanel.estimatedDelivery)}
                                    </p>
                                  )}
                                  <button
                                    type="button"
                                    disabled={customerTrackingLoadingId === String(order.id)}
                                    className="text-xs underline underline-offset-4 disabled:opacity-50 focus-ring"
                                    onClick={() => loadCustomerTracking(order)}
                                  >
                                    Perbarui status
                                  </button>
                                </div>
                                {trackingError && (
                                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#8A4038]">
                                    <p role="alert">{trackingError}</p>
                                    <button type="button" className="underline underline-offset-4" onClick={() => loadCustomerTracking(order)}>Coba lagi</button>
                                  </div>
                                )}
                                {trackingPanel.providerUnavailable && (
                                  <p role="status" className="mt-3 text-xs text-[#686864]">
                                    {trackingPanel.updatedAt
                                      ? `Pembaruan terakhir pada ${formatTrackingTime(trackingPanel.updatedAt)}. Status tersimpan tetap ditampilkan.`
                                      : 'Belum ada pembaruan tersimpan. Silakan periksa kembali nanti.'}
                                  </p>
                                )}
                                {customerTrackingLoadingId === String(order.id) && (
                                  <div role="status" className="mt-4 space-y-3" aria-label="Memuat riwayat pengiriman">
                                    {[0, 1].map((item) => (
                                      <div key={item} className="animate-pulse border-l border-[#D8D8D4] py-2 pl-4">
                                        <div className="h-3 w-36 bg-[#E9E9E6]" />
                                        <div className="mt-2 h-3 w-56 max-w-full bg-[#E9E9E6]" />
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {customerTrackingLoadingId !== String(order.id)
                                  && !trackingError && trackingPanel.events?.length === 0 && (
                                    <p className="mt-4 text-sm text-[#686864]">
                                      Paket belum dijemput kurir. Kami akan memperbarui status di sini.
                                    </p>
                                  )}
                                {trackingPanel.events?.length > 0 && (
                                  <ol className="mt-4 ml-1 space-y-4 border-l border-[#D8D8D4] pl-5">
                                    {trackingPanel.events.map((event, index) => (
                                      <li key={`${event.occurredAt}-${index}`} className="relative">
                                        <span
                                          aria-hidden="true"
                                          className={`absolute -left-[25px] top-1 h-2.5 w-2.5 border ${index === 0 ? 'border-black bg-black' : 'border-[#B8B8B3] bg-[#F7F7F5]'}`}
                                        />
                                        <p className="text-sm font-medium">{event.label || formatTrackingStatus(event.status)}</p>
                                        {event.note && <p className="mt-1 text-xs leading-relaxed text-[#686864]">{event.note}</p>}
                                        <time className="mt-1 block text-[10px] text-[#686864]" dateTime={event.occurredAt}>
                                          {formatTrackingTime(event.occurredAt)}
                                        </time>
                                      </li>
                                    ))}
                                  </ol>
                                )}
                              </motion.section>
                            )}
                          </AnimatePresence>
                        </div>
                      )}
                      <div className="divide-y divide-[#E9E9E6]">
                        {order.items.map((item, index) => (
                          <div key={`${item.name}-${item.size}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                            <p>{item.name} <span className="text-xs text-[#8A8A86]">· Ukuran {item.size} · Jumlah {item.quantity}</span></p>
                            <p>{formatPrice(item.unitPrice * item.quantity, order.currencyCode)}</p>
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 flex justify-between text-sm text-[#686864]">
                        <span>Pengiriman</span>
                        <span>{order.shipping === 0 ? 'Gratis' : formatPrice(order.shipping, order.currencyCode)}</span>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </motion.div>
      )
    }

    if (currentView === 'plp') {
      return (
        <motion.div key="plp" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-[1400px] px-4 pb-16 pt-28 md:px-8">
            {collectionMode === 'men' && (
              <div className="relative mb-8 h-[320px] overflow-hidden bg-[#E6E4DF] md:h-[460px]">
                <ResponsiveImage src="https://images.unsplash.com/photo-1617137968427-85924c800a22?auto=format&fit=crop&w=1800&q=85" alt="AUREVÉ menswear autumn campaign" width={1800} height={1000} sizes="100vw" className="h-full w-full object-cover object-[50%_25%] md:object-[50%_30%]" />
                <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/25 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-6 text-white md:p-10">
                  <p className="nav-label mb-3 text-white">Autumn / Winter 26 · Menswear</p>
                  <h2 className="max-w-xl font-display text-5xl leading-none md:text-7xl">Form with purpose.</h2>
                </div>
              </div>
            )}
            {collectionMode === 'accessories' && (
              <div className="relative mb-8 h-[320px] overflow-hidden bg-[#DAD7D1] md:h-[460px]">
                <ResponsiveImage src="https://images.unsplash.com/photo-1511499767150-a48a237f0083?auto=format&fit=crop&w=1800&q=85" alt="AUREVÉ acetate sunglasses" width={1800} height={1000} sizes="100vw" className="h-full w-full object-cover object-center" />
                <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/25 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-6 text-white md:p-10">
                  <p className="nav-label mb-3 text-white">AUREVÉ · Objects of intention</p>
                  <h2 className="max-w-xl font-display text-5xl leading-none md:text-7xl">The finishing touch.</h2>
                </div>
              </div>
            )}
            <div className="mb-8 flex items-end justify-between gap-4 border-b border-[#D8D8D4] pb-5">
              <div>
                <p className="nav-label text-[#8A8A86]">{collectionMode === 'men' ? 'AUREVÉ Menswear' : collectionMode === 'women' ? 'AUREVÉ Womenswear' : collectionMode === 'accessories' ? 'AUREVÉ Accessories' : 'Collection'}</p>
                <h1 className="font-display text-5xl md:text-7xl">{collectionMode === 'men' ? "The Men's Collection" : collectionMode === 'women' ? "The Women's Collection" : collectionMode === 'accessories' ? 'Objects of Intention' : 'Autumn / Winter 26'}</h1>
              </div>
              <div className="hidden items-center gap-3 md:flex">
                <button className="nav-button border border-[#D8D8D4] px-4 py-3 text-[11px] uppercase tracking-[0.28em]" onClick={() => setFiltersOpen(true)}>
                  Filters
                </button>
                <label className="sr-only" htmlFor="desktop-sort">Sort products</label>
                <select id="desktop-sort" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)} className="border border-[#D8D8D4] bg-white px-4 py-3 text-[11px] uppercase tracking-[0.18em] focus-ring">
                  <option value="recommended">Sort: Recommended</option>
                  <option value="price-low">Price: Low to high</option>
                  <option value="price-high">Price: High to low</option>
                  <option value="name">Name: A to Z</option>
                </select>
              </div>
            </div>
            <div className="mb-8 flex gap-3 overflow-x-auto pb-2 md:hidden">
              {activeFilterOptions.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`whitespace-nowrap border px-4 py-3 text-[10px] uppercase tracking-[0.24em] ${
                    selectedFilter === option ? 'border-black bg-black text-white' : 'border-[#D8D8D4] bg-transparent text-black'
                  }`}
                  onClick={() => setSelectedFilter(option)}
                >
                  {option}
                </button>
              ))}
            </div>
            <div className="mb-6 grid grid-cols-2 gap-3 md:hidden">
              <label className="block">
                <span className="nav-label mb-2 block text-[#686864]">Price</span>
                <select value={priceFilter} onChange={(event) => setPriceFilter(event.target.value)} className="w-full border border-[#D8D8D4] bg-white px-3 py-3 text-xs focus-ring">
                  <option value="all">All prices</option>
                  <option value="under-3m">Under Rp3.000.000</option>
                  <option value="3m-6m">Rp3.000.000–Rp5.999.999</option>
                  <option value="6m-9m">Rp6.000.000–Rp9.000.000</option>
                  <option value="over-9m">Over Rp9.000.000</option>
                </select>
              </label>
              <label className="block">
                <span className="nav-label mb-2 block text-[#686864]">Sort</span>
                <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value)} className="w-full border border-[#D8D8D4] bg-white px-3 py-3 text-xs focus-ring">
                  <option value="recommended">Recommended</option>
                  <option value="price-low">Price: Low to high</option>
                  <option value="price-high">Price: High to low</option>
                  <option value="name">Name: A to Z</option>
                </select>
              </label>
            </div>
            {wishlistError && <p role="alert" className="mb-4 text-sm text-[#B3261E]">{wishlistError}</p>}
            <p className="mb-3 text-xs text-[#686864]" aria-live="polite">{filteredProducts.length} {filteredProducts.length === 1 ? 'piece' : 'pieces'}</p>
            {filteredProducts.length > 0 ? (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {filteredProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  isSaved={wishlist.includes(product.id)}
                  onToggleSaved={() => handleToggleFavorite(product.id)}
                  onClick={() => openProduct(product)}
                  onQuickAdd={() => handleQuickAdd(product)}
                />
              ))}
              </div>
            ) : (
              <div className="border-y border-[#D8D8D4] py-16 text-center">
                <p className="font-display text-3xl">No pieces match these filters.</p>
                <button type="button" className="mt-4 text-xs uppercase tracking-[0.18em] underline underline-offset-4" onClick={() => { setSelectedFilter('All'); setPriceFilter('all'); }}>
                  Clear filters
                </button>
              </div>
            )}
          </section>
        </motion.div>
      )
    }

    if (currentView === 'pdp') {
      if (!selectedProduct) {
        if (!productCatalogLoaded) {
          return (
            <motion.div key="pdp-loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <section
                aria-label="Memuat detail produk"
                aria-busy="true"
                className="mx-auto max-w-[1440px] px-4 pb-20 pt-28 md:px-8"
              >
                <span className="sr-only">Memuat detail produk…</span>
                <div className="mb-6 h-4 w-36 animate-pulse bg-[#E9E7E2]" />
                <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="space-y-4 md:col-span-1">
                      {[1, 2, 3].map((image) => (
                        <div key={image} className="h-28 w-full animate-pulse bg-[#E9E7E2]" />
                      ))}
                    </div>
                    <div className="h-[540px] animate-pulse bg-[#E9E7E2] md:col-span-2 md:h-[760px]" />
                  </div>
                  <div className="space-y-6 border border-[#D8D8D4] bg-white p-6 md:p-8">
                    <div className="space-y-4">
                      <div className="h-3 w-24 animate-pulse bg-[#E9E7E2]" />
                      <div className="h-14 w-4/5 animate-pulse bg-[#E9E7E2]" />
                      <div className="h-7 w-32 animate-pulse bg-[#E9E7E2]" />
                      <div className="h-16 animate-pulse border-y border-[#D8D8D4] bg-[#F7F7F5]" />
                      <div className="h-20 animate-pulse bg-[#F7F7F5]" />
                    </div>
                    <div className="space-y-4">
                      <div className="h-4 w-28 animate-pulse bg-[#E9E7E2]" />
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        {[1, 2, 3, 4, 5].map((size) => (
                          <div key={size} className="h-14 animate-pulse border border-[#D8D8D4] bg-[#F7F7F5]" />
                        ))}
                      </div>
                      <div className="h-14 animate-pulse bg-black" />
                    </div>
                    <div className="space-y-3 border-t border-[#D8D8D4] pt-4">
                      {[1, 2, 3, 4, 5].map((section) => (
                        <div key={section} className="h-11 animate-pulse border-t border-[#D8D8D4] bg-[#F7F7F5]" />
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            </motion.div>
          )
        }
        return (
          <motion.div key="pdp-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <section className="mx-auto max-w-2xl px-4 pb-20 pt-36 text-center">
              <p className="nav-label text-[#8A8A86]">Katalog AUREVÉ</p>
              <h1 className="mt-3 font-display text-4xl">{productCatalogLoaded ? 'Produk tidak ditemukan' : 'Memuat produk…'}</h1>
              <button type="button" className="mt-6 text-xs uppercase tracking-[0.18em] underline underline-offset-4" onClick={navigateHome}>Kembali ke beranda</button>
            </section>
          </motion.div>
        )
      }
      return (
        <motion.div key="pdp" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-[1440px] px-4 pb-20 pt-28 md:px-8">
            <div className="mb-6 flex items-center gap-2 text-[10px] uppercase tracking-[0.26em] text-[#8A8A86]">
              <button type="button" className="inline-flex items-center gap-2 hover:text-black" onClick={() => setCurrentView('plp')}>
                <ChevronRight className="h-3 w-3 rotate-180" />
                Kembali ke koleksi
              </button>
            </div>
            <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-4 md:col-span-1">
                  {selectedProduct.gallery.map((image, index) => (
                    <button
                      key={image}
                      type="button"
                      className={`relative block h-28 w-full overflow-hidden border transition-colors ${
                        selectedImageIndex === index ? 'border-black' : 'border-[#D8D8D4]'
                      }`}
                      onClick={() => setSelectedImageIndex(index)}
                    >
                      <ResponsiveImage src={image} alt={selectedProduct.name} width={390} height={520} sizes="(max-width: 768px) 25vw, 12vw" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
                <div className="md:col-span-2">
                  <div className="relative overflow-hidden border border-[#D8D8D4] bg-[#F7F7F5]">
                    <ZoomableImage src={selectedProduct.gallery[selectedImageIndex]} alt={selectedProduct.name} containerClassName="h-[540px] w-full md:h-[760px]" />
                  </div>
                </div>
              </div>

              <aside className="lg:sticky lg:top-28 lg:h-fit">
                <div className="space-y-6 border border-[#D8D8D4] bg-white p-6 md:p-8">
                  <div className="space-y-3">
                    <p className="nav-label text-[#8A8A86]">{selectedProduct.category}</p>
                    <h1 className="font-display text-5xl leading-none">{selectedProduct.name}</h1>
                    <div className="flex items-center justify-between">
                      <p className="text-xl">{formatPrice(selectedProduct.price)}</p>
                      <span className="text-[10px] uppercase tracking-[0.16em] text-[#686864]">Ulasan belum tersedia</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-4 border-y border-[#D8D8D4] py-4 text-sm">
                      <div><dt className="text-xs text-[#686864]">Warna</dt><dd className="mt-1">{selectedProduct.color}</dd></div>
                      <div><dt className="text-xs text-[#686864]">Bahan</dt><dd className="mt-1">{selectedProduct.material}</dd></div>
                    </dl>
                    {selectedProduct.description && <p className="text-sm leading-relaxed text-[#30302E]">{selectedProduct.description}</p>}
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="nav-label text-[#686864]">Pilih ukuran</p>
                      <button
                        type="button"
                        aria-expanded={sizeGuideOpen}
                        aria-controls="product-size-guide"
                        className="text-xs text-[#686864] underline underline-offset-4 focus-ring"
                        onClick={() => setSizeGuideOpen((open) => !open)}
                      >
                        {sizeGuideOpen ? 'Tutup panduan ukuran' : 'Panduan ukuran'}
                      </button>
                    </div>
                    <div className={`grid gap-2 ${selectedProduct.sizes.includes('One Size') ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-5'}`}>
                      {selectedProduct.sizes.map((size) => {
                        const availability = selectedProduct.stockBySize?.[size] ?? 'out'
                        const isDisabled = availability === 'out'
                        const active = selectedSize === size
                        return (
                          <button
                            key={size}
                            type="button"
                            disabled={isDisabled}
                            aria-pressed={active}
                            aria-label={`${size}, ${availability === 'out' ? 'Habis' : availability === 'low' ? 'Tersisa sedikit' : 'Tersedia'}`}
                            className={`flex min-h-14 flex-col items-center justify-center gap-1 border px-2 py-2 text-[11px] uppercase tracking-[0.14em] transition-all ${
                              active
                                ? 'border-black bg-black text-white'
                                : isDisabled
                                  ? 'border-[#D8D8D4] bg-[#F7F7F5] text-[#686864]'
                                  : 'border-[#D8D8D4] bg-white text-black hover:border-black'
                            }`}
                            onClick={() => {
                              setSelectedSize(size)
                              setError('')
                            }}
                          >
                            <span>{size}</span>
                            <span
                              className="text-[9px] normal-case tracking-normal"
                              style={{
                                color: active ? '#FFFFFF' : availability === 'out'
                                  ? CUSTOMER_STATUS_COLORS.danger
                                  : availability === 'low'
                                    ? CUSTOMER_STATUS_COLORS.warning
                                    : CUSTOMER_STATUS_COLORS.completed,
                              }}
                            >
                              {availability === 'out' ? 'Habis' : availability === 'low' ? 'Tersisa sedikit' : 'Tersedia'}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                    <AnimatePresence initial={false}>
                      {sizeGuideOpen && (
                        <motion.div
                          id="product-size-guide"
                          initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                          transition={{ duration: reduceMotion ? 0 : 0.2 }}
                          className="overflow-hidden border border-[#D8D8D4] bg-[#F7F7F5] p-4"
                        >
                          <p className="nav-label text-[#686864]">{selectedProduct.category} · Panduan ukuran</p>
                          <table className="mt-3 w-full border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-[#D8D8D4] text-[#686864]">
                                <th scope="col" className="py-2 font-medium">Ukuran</th>
                                <th scope="col" className="py-2 font-medium">Ketersediaan produk ini</th>
                              </tr>
                            </thead>
                            <tbody>
                              {categorySizeOptions.map((size) => {
                                const productHasSize = selectedProduct.sizes.includes(size)
                                const availability = selectedProduct.stockBySize?.[size] ?? 'out'
                                return (
                                  <tr key={size} className="border-b border-[#D8D8D4] last:border-0">
                                    <th scope="row" className="py-2 font-medium">{size}</th>
                                    <td className="py-2 text-[#686864]">
                                      {!productHasSize ? 'Tidak tersedia pada produk ini' : availability === 'out' ? 'Habis' : availability === 'low' ? 'Tersisa sedikit' : 'Tersedia'}
                                    </td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                          <p className="mt-3 text-xs leading-relaxed text-[#686864]">
                            Ukuran mengikuti label pada produk. Detail ukuran badan belum tersedia.
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    {error && <p role="alert" className="text-sm text-[#8A4038]">{error}</p>}
                  </div>

                  <button
                    type="button"
                    disabled={!canAddSelectedSize}
                    aria-describedby={addToBagReason ? 'add-to-bag-reason' : undefined}
                    className="w-full border border-black bg-black px-6 py-4 text-[11px] uppercase tracking-[0.26em] text-white transition-colors hover:bg-[#30302E] focus-ring disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={handleAddToBag}
                  >
                    Tambahkan ke bag
                  </button>
                  {addToBagReason && <p id="add-to-bag-reason" role="status" className="text-xs text-[#686864]">{addToBagReason}</p>}

                  <div className="space-y-3 border-t border-[#D8D8D4] pt-4">
                    {[
                      { key: 'size', label: 'Ukuran & fit', content: `Ukuran yang tersedia: ${selectedProduct.sizes.join(', ')}. Detail ukuran badan belum tersedia untuk produk ini.` },
                      { key: 'composition', label: 'Komposisi', content: selectedProduct.material },
                      { key: 'care', label: 'Perawatan', content: 'Petunjuk perawatan belum tersedia untuk produk ini.' },
                      { key: 'shipping', label: 'Pengiriman', content: 'Pengiriman standar diperkirakan 3–5 hari kerja; ekspres 1–2 hari kerja. Gratis ongkir standar berlaku mulai Rp8.000.000.' },
                      { key: 'returns', label: 'Retur', content: 'Kebijakan retur belum dikonfigurasi untuk toko demo ini. Silakan hubungi layanan pelanggan untuk informasi lebih lanjut.' },
                    ].map((item) => (
                      <AccordionItem
                        key={item.key}
                        title={item.label}
                        content={item.content}
                        isOpen={openAccordion === item.key}
                        onToggle={() => setOpenAccordion(openAccordion === item.key ? '' : item.key)}
                      />
                    ))}
                  </div>
                </div>
              </aside>
            </div>
          </section>
        </motion.div>
      )
    }

    if (currentView === 'journal') {
      return (
        <motion.div key="journal" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-[1440px] px-4 pb-20 pt-28 md:px-8">
            <div className="mb-8 border-b border-[#D8D8D4] pb-6">
              <p className="nav-label text-[#8A8A86]">Notes on modern living</p>
              <h1 className="font-display text-6xl md:text-8xl">The Journal</h1>
            </div>

            <button type="button" className="group relative block w-full overflow-hidden text-left" onClick={() => openCollection()}>
              <ResponsiveImage src="https://images.unsplash.com/photo-1509631179647-0177331693ae?auto=format&fit=crop&w=1800&q=85" alt="Autumn fashion editorial" width={1800} height={900} sizes="100vw" className="h-[440px] w-full object-cover transition-transform duration-200 group-hover:scale-[1.02] md:h-[660px]" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-6 text-white md:p-12">
                <p className="nav-label mb-3 text-white">Autumn / Winter 26 · The edit</p>
                <h2 className="max-w-3xl font-display text-5xl leading-[0.95] md:text-7xl">A study in considered layers</h2>
                <span className="mt-5 inline-flex items-center gap-3 text-[10px] uppercase tracking-[0.26em]">Explore the collection <ArrowRight className="h-4 w-4" /></span>
              </div>
            </button>

            <div className="mt-16 grid gap-10 md:grid-cols-[0.7fr_1.3fr]">
              <div>
                <p className="nav-label text-[#8A8A86]">From the journal</p>
                <h2 className="mt-3 font-display text-5xl leading-none md:text-6xl">Objects, people, places.</h2>
              </div>
              <div className="grid gap-x-5 gap-y-10 sm:grid-cols-2">
                {articles.map((story) => (
                  <button key={story.id} type="button" className="group text-left" onClick={() => { setSelectedArticle(story); setCurrentView('article'); }}>
                    <ResponsiveImage src={story.image} alt={story.alt} width={900} height={1125} sizes="(max-width: 640px) 50vw, 25vw" className="aspect-[4/5] w-full object-cover transition-transform duration-200 group-hover:scale-[1.01]" />
                    <p className="nav-label mt-4 text-[#8A8A86]">{story.category}</p>
                    <h3 className="mt-2 font-display text-3xl leading-tight">{story.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-[#8A8A86]">{story.excerpt}</p>
                  </button>
                ))}
              </div>
            </div>
          </section>
        </motion.div>
      )
    }

    if (currentView === 'article' && selectedArticle) {
      return (
        <motion.article key={`article-${selectedArticle.id}`} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }} className="mx-auto max-w-[1100px] px-4 pb-20 pt-28 md:px-8">
          <button type="button" className="mb-8 inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.24em] text-[#8A8A86] hover:text-black" onClick={() => setCurrentView('journal')}>
            <ChevronRight className="h-3 w-3 rotate-180" /> Back to Journal
          </button>
          <ResponsiveImage src={selectedArticle.image} alt={selectedArticle.alt} width={900} height={1200} sizes="(max-width: 720px) 100vw, 720px" className="max-h-[680px] w-full object-cover" />
          <div className="mx-auto max-w-[720px] py-10">
            <p className="nav-label text-[#8A8A86]">{selectedArticle.category}</p>
            <h1 className="mt-3 font-display text-5xl leading-[0.95] md:text-7xl">{selectedArticle.title}</h1>
            <p className="mt-5 border-b border-[#D8D8D4] pb-6 text-lg leading-relaxed text-[#686864]">{selectedArticle.excerpt}</p>
            <div className="whitespace-pre-line py-8 text-base leading-8 text-[#30302E]">{selectedArticle.body}</div>
          </div>
        </motion.article>
      )
    }

    if (currentView === 'admin') {
      if (user?.role !== 'admin') {
        return (
          <motion.section key="admin-login" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} className="mx-auto max-w-xl px-4 pb-24 pt-36">
            <div className="border border-[#D8D8D4] bg-white p-6 md:p-9">
              <p className="nav-label text-[#686864]">Restricted area</p>
              <h1 className="mt-3 font-display text-5xl">CMS sign in</h1>
              <p className="mt-3 text-sm leading-relaxed text-[#686864]">Administrator access is separate from customer accounts.</p>
              <form className="mt-8 space-y-5" onSubmit={handleAdminLogin}>
                <InputField label="Admin email" type="email" value={adminLoginForm.email} onChange={(value) => setAdminLoginForm((form) => ({ ...form, email: value }))} required autoComplete="username" />
                <InputField label="Admin password" type="password" value={adminLoginForm.password} onChange={(value) => setAdminLoginForm((form) => ({ ...form, password: value }))} required autoComplete="current-password" />
                {adminLoginError && <p role="alert" className="text-sm text-[#B3261E]">{adminLoginError}</p>}
                <button type="submit" disabled={adminLoginBusy} className="w-full border border-black bg-black px-5 py-4 text-[10px] uppercase tracking-[0.22em] text-white disabled:opacity-50">
                  {adminLoginBusy ? 'Signing in' : 'Sign in to CMS'}
                </button>
              </form>
              <button type="button" className="mt-5 text-xs uppercase tracking-[0.18em] text-[#686864] underline underline-offset-4" onClick={navigateHome}>Return to storefront</button>
            </div>
          </motion.section>
        )
      }

      return (
        <motion.div key="admin" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-[1440px] px-4 pb-20 pt-28 md:px-8">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-5 border-b border-[#D8D8D4] pb-6">
              <div>
                <p className="nav-label text-[#8A8A86]">AUREVÉ · Administration</p>
                <h1 className="font-display text-6xl md:text-7xl">Content studio</h1>
              </div>
              <div className="flex gap-2">
                <button type="button" className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.24em]" onClick={refreshCms}>Refresh</button>
                <button type="button" className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.24em]" onClick={() => setCurrentView('home')}>View storefront</button>
              </div>
            </div>

            <div role="tablist" aria-label="CMS sections" className="mb-8 flex overflow-x-auto border-b border-[#D8D8D4]">
              {[
                { id: 'products', label: `Products (${adminProducts.length})` },
                { id: 'articles', label: `Journal (${adminArticles.length})` },
                { id: 'orders', label: `Orders (${adminOrders.length})` },
                { id: 'contact', label: 'Contact' },
                { id: 'audit', label: 'Activity' },
              ].map((tab) => (
                <button key={tab.id} type="button" role="tab" aria-selected={adminTab === tab.id} className={`whitespace-nowrap border-b-2 px-5 py-4 text-[10px] uppercase tracking-[0.22em] ${adminTab === tab.id ? 'border-black text-black' : 'border-transparent text-[#8A8A86]'}`} onClick={() => { setAdminTab(tab.id); setCmsError(''); setCmsNotice(''); }}>
                  {tab.label}
                </button>
              ))}
            </div>

            {cmsError && <p role="alert" className="mb-5 border border-[#B3261E]/30 bg-white px-4 py-3 text-sm text-[#B3261E]">{cmsError}</p>}
            {cmsNotice && <p role="status" className="mb-5 border border-[#D8D8D4] bg-white px-4 py-3 text-sm">{cmsNotice}</p>}
            {cmsLoading ? (
              <p className="py-12 text-sm text-[#8A8A86]">Loading content…</p>
            ) : (
              <>
                {adminTab === 'products' && (
                  <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr]">
                    <section aria-label="Product list">
                      <div className="mb-4 flex items-end justify-between border-b border-[#D8D8D4] pb-3">
                        <div>
                          <p className="nav-label text-[#8A8A86]">Catalog</p>
                          <h2 className="font-display text-4xl">Products</h2>
                        </div>
                        <button type="button" className="border border-black bg-black px-4 py-3 text-[10px] uppercase tracking-[0.2em] text-white" onClick={() => { resetProductDraft(); setCmsNotice('Product editor is ready for a new listing.'); productFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                          Add product
                        </button>
                      </div>
                      <label className="mb-4 block">
                        <span className="sr-only">Search CMS products</span>
                        <input type="search" value={adminProductQuery} onChange={(event) => setAdminProductQuery(event.target.value)} placeholder="Search products" className="w-full border border-[#D8D8D4] bg-white px-3 py-3 text-sm outline-none focus:border-black" />
                      </label>
                      <button
                        type="button"
                        aria-pressed={lowStockOnly}
                        className={`mb-4 border px-3 py-2 text-[10px] uppercase tracking-[0.15em] ${lowStockOnly ? 'border-black bg-black text-white' : 'border-[#D8D8D4] bg-white'}`}
                        onClick={() => setLowStockOnly((current) => !current)}
                      >
                        Stok menipis atau habis
                      </button>
                      <div className="divide-y divide-[#D8D8D4]">
                        {adminProducts.filter((product) => [product.name, product.category, product.audience]
                          .join(' ').toLowerCase().includes(adminProductQuery.toLowerCase()))
                          .filter((product) => !lowStockOnly || product.sizes.some((size) => (product.stockBySize?.[size] ?? 0) <= 2))
                          .map((product) => (
                          <div key={product.id} className="flex flex-wrap items-center gap-4 py-4">
                            <ResponsiveImage src={product.gallery[0]} alt={product.name} width={160} height={200} sizes="64px" className="h-20 w-16 border border-[#D8D8D4] object-cover" />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium">{product.name}</p>
                              <p className="mt-1 text-xs text-[#8A8A86]">{product.category} · {product.audience} · {formatPrice(product.price)}</p>
                              <p className="mt-1 text-[10px] uppercase tracking-[0.18em]">
                                {product.missingFields?.length
                                  ? 'Belum siap tayang'
                                  : product.isActive ? 'Live' : 'Hidden'}
                              </p>
                              {!!product.missingFields?.length && (
                                <div className="mt-2 max-w-md border border-[#9A6700]/30 bg-[#9A6700]/5 px-3 py-2 text-[#79612C]">
                                  <p className="text-[10px] uppercase tracking-[0.12em]">Belum siap tayang</p>
                                  <p className="mt-1 text-xs">
                                    Kurang: {product.missingFields.map((field) => productReadinessLabels[field] || field).join(', ')}.
                                  </p>
                                </div>
                              )}
                            </div>
                            <div className="flex gap-2">
                              <button type="button" className="border border-[#D8D8D4] bg-white px-3 py-2 text-[10px] uppercase tracking-[0.15em]" onClick={() => { editProduct(product); productFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>Edit</button>
                              <button type="button" className="border border-[#B3261E]/40 bg-white px-3 py-2 text-[10px] uppercase tracking-[0.15em] text-[#B3261E]" onClick={() => deleteProduct(product)}>Delete</button>
                              <button type="button" className="border border-[#D8D8D4] bg-white px-3 py-2 text-[10px] uppercase tracking-[0.15em]" onClick={() => {
                                if (product.isActive && !window.confirm(`Hide "${product.name}" from the storefront?`)) return
                                toggleProductActive(product)
                              }} disabled={!product.isActive && !!product.missingFields?.length}>
                                {product.isActive ? 'Hide' : product.missingFields?.length ? 'Belum siap tayang' : 'Publish'}
                              </button>
                            </div>
                            <div className="basis-full border-t border-[#E9E9E6] pt-3">
                              <p className="mb-3 nav-label text-[#686864]">Inventory</p>
                              <div className="flex flex-wrap items-end gap-3">
                                {product.sizes.map((size) => {
                                  const stock = inventoryDraft[product.id]?.[size] ?? product.stockBySize?.[size] ?? 0
                                  const stockNumber = Number(product.stockBySize?.[size] ?? 0)
                                  const hasUnsavedInventory = product.sizes.some((variant) => (
                                    Number(inventoryDraft[product.id]?.[variant] ?? product.stockBySize?.[variant] ?? 0)
                                    !== Number(product.stockBySize?.[variant] ?? 0)
                                  ))
                                  const stockLabel = stockNumber === 0 ? 'Habis' : stockNumber <= 2 ? 'Menipis' : 'Normal'
                                  const stockColor = stockNumber === 0
                                    ? 'text-[#B3261E]'
                                    : stockNumber <= 2 ? 'text-[#9A6700]' : 'text-[#287044]'
                                  return (
                                    <label key={size} className="block">
                                      <span className="mb-1 block text-[10px] uppercase tracking-[0.14em] text-[#686864]">{size} · <span className={stockColor}>{stockLabel}</span></span>
                                      <input
                                        type="number"
                                        min="0"
                                        max="100000"
                                        step="1"
                                        value={stock}
                                        onChange={(event) => setInventoryDraft((current) => ({
                                          ...current,
                                          [product.id]: {
                                            ...(current[product.id] || product.stockBySize || {}),
                                            [size]: event.target.value,
                                          },
                                        }))}
                                        className="h-10 w-20 border border-[#D8D8D4] bg-white px-2 text-sm outline-none focus:border-black"
                                      />
                                      <span className="mt-1 flex gap-1">
                                        <button type="button" aria-label={`Decrease ${size} stock for ${product.name}`} disabled={cmsSaving || hasUnsavedInventory || stockNumber <= 0} className="h-7 w-9 border border-[#D8D8D4] disabled:opacity-40" onClick={() => adjustInventory(product, size, -1)}>-1</button>
                                        <button type="button" aria-label={`Increase ${size} stock for ${product.name}`} disabled={cmsSaving || hasUnsavedInventory || stockNumber >= 100000} className="h-7 w-9 border border-[#D8D8D4] disabled:opacity-40" onClick={() => adjustInventory(product, size, 1)}>+1</button>
                                      </span>
                                    </label>
                                  )
                                })}
                                <button type="button" disabled={cmsSaving} className="h-10 border border-black bg-black px-4 text-[10px] uppercase tracking-[0.16em] text-white disabled:opacity-50" onClick={() => saveInventory(product)}>Save stock</button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    <form ref={productFormRef} className="scroll-mt-24 space-y-4 border border-[#D8D8D4] bg-white p-5 md:p-6" onSubmit={saveProduct}>
                      <div className="flex items-start justify-between gap-4 border-b border-[#D8D8D4] pb-4">
                        <div>
                          <p className="nav-label text-[#8A8A86]">{editingProductId ? 'Edit listing' : 'New listing'}</p>
                          <h2 className="font-display text-3xl">{editingProductId ? 'Product details' : 'Add product'}</h2>
                        </div>
                        {editingProductId && <button type="button" className="text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]" onClick={resetProductDraft}>Clear</button>}
                      </div>
                      <CmsField label="Product name" value={productDraft.name} onChange={(value) => setProductValue('name', value)} />
                      <div className="grid gap-4 sm:grid-cols-2">
                        <CmsField label="Price (IDR)" type="number" value={productDraft.price} onChange={(value) => setProductValue('price', value)} />
                        <CmsField label="Category" value={productDraft.category} onChange={(value) => setProductValue('category', value)} />
                        <CmsField label="Color" value={productDraft.color} onChange={(value) => setProductValue('color', value)} required />
                        <CmsField label="Material" value={productDraft.material} onChange={(value) => setProductValue('material', value)} required />
                        <div>
                          <CmsField label="Package weight (grams)" type="number" value={productDraft.weightGrams} onChange={(value) => setProductValue('weightGrams', value)} />
                          {productPackageErrors.weightGrams && <p className="mt-1 text-xs text-[#B3261E]">{productPackageErrors.weightGrams}</p>}
                        </div>
                        <div>
                          <CmsField label="Package length (cm)" type="number" value={productDraft.lengthCm} onChange={(value) => setProductValue('lengthCm', value)} />
                          {productPackageErrors.lengthCm && <p className="mt-1 text-xs text-[#B3261E]">{productPackageErrors.lengthCm}</p>}
                        </div>
                        <div>
                          <CmsField label="Package width (cm)" type="number" value={productDraft.widthCm} onChange={(value) => setProductValue('widthCm', value)} />
                          {productPackageErrors.widthCm && <p className="mt-1 text-xs text-[#B3261E]">{productPackageErrors.widthCm}</p>}
                        </div>
                        <div>
                          <CmsField label="Package height (cm)" type="number" value={productDraft.heightCm} onChange={(value) => setProductValue('heightCm', value)} />
                          {productPackageErrors.heightCm && <p className="mt-1 text-xs text-[#B3261E]">{productPackageErrors.heightCm}</p>}
                        </div>
                        <label className="block"><span className="mb-2 block text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">Audience</span><select value={productDraft.audience} onChange={(event) => setProductValue('audience', event.target.value)} className="w-full border-b border-[#D8D8D4] bg-transparent py-3 text-sm"><option value="women">Women</option><option value="men">Men</option><option value="unisex">Unisex</option></select></label>
                        <label className="flex items-center gap-3 text-sm">
                          <input
                            type="checkbox"
                            checked={productDraft.isFeatured}
                            onChange={(event) => setProductValue('isFeatured', event.target.checked)}
                            className="h-4 w-4 accent-black"
                          />
                          <span>Tampilkan di Best sellers</span>
                        </label>
                        <CmsField label="Sizes (comma separated)" value={productDraft.sizes} onChange={(value) => setProductValue('sizes', value)} required />
                      </div>
                      <CmsImagePicker
                        label="Product images"
                        images={productDraft.gallery.split(/\r?\n/).map((image) => image.trim()).filter(Boolean)}
                        onFilesSelected={handleProductImageChange}
                        onRemove={(index) => setProductValue('gallery', productDraft.gallery.split(/\r?\n/).filter((_image, imageIndex) => imageIndex !== index).join('\n'))}
                        busy={imageUploadBusy}
                        multiple
                        required={!productDraft.gallery.trim()}
                      />
                      <CmsField label="Description" type="textarea" rows={3} value={productDraft.description} onChange={(value) => setProductValue('description', value)} />
                      <button type="submit" disabled={cmsSaving || imageUploadBusy} className="w-full border border-black bg-black px-5 py-4 text-[10px] uppercase tracking-[0.22em] text-white disabled:opacity-50">{imageUploadBusy ? 'Uploading image' : cmsSaving ? 'Saving' : editingProductId ? 'Save product' : 'Create product'}</button>
                    </form>
                  </div>
                )}

                {adminTab === 'articles' && (
                  <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr]">
                    <section aria-label="Journal article list">
                      <div className="mb-4 flex items-end justify-between border-b border-[#D8D8D4] pb-3">
                        <div><p className="nav-label text-[#8A8A86]">Editorial</p><h2 className="font-display text-4xl">Journal</h2></div>
                        <button type="button" className="border border-black bg-black px-4 py-3 text-[10px] uppercase tracking-[0.2em] text-white" onClick={() => { resetArticleDraft(); setCmsNotice('Article editor is ready for a new story.'); articleFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>New article</button>
                      </div>
                      <div className="divide-y divide-[#D8D8D4]">
                        {adminArticles.map((article) => (
                          <div key={article.id} className="flex items-center gap-4 py-4">
                            <ResponsiveImage src={article.image} alt={article.alt} width={160} height={200} sizes="64px" className="h-20 w-16 object-cover" />
                            <div className="min-w-0 flex-1"><p className="text-sm font-medium">{article.title}</p><p className="mt-1 text-xs text-[#8A8A86]">{article.category} · {article.status}</p></div>
                            <div className="flex gap-2">
                              <button type="button" className="border border-[#D8D8D4] bg-white px-3 py-2 text-[10px] uppercase tracking-[0.15em]" onClick={() => { editArticle(article); articleFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>Edit</button>
                              <button type="button" className="border border-[#B3261E]/40 bg-white px-3 py-2 text-[10px] uppercase tracking-[0.15em] text-[#B3261E]" onClick={() => deleteArticle(article)}>Delete</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    <form ref={articleFormRef} className="scroll-mt-24 space-y-4 border border-[#D8D8D4] bg-white p-5 md:p-6" onSubmit={saveArticle}>
                      <div className="border-b border-[#D8D8D4] pb-4"><p className="nav-label text-[#8A8A86]">{editingArticleId ? 'Edit story' : 'New story'}</p><h2 className="font-display text-3xl">Article details</h2></div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <CmsField label="Category" value={articleDraft.category} onChange={(value) => setArticleValue('category', value)} required />
                        <label className="block"><span className="mb-2 block text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">Status</span><select value={articleDraft.status} onChange={(event) => setArticleValue('status', event.target.value)} className="w-full border-b border-[#D8D8D4] bg-transparent py-3 text-sm"><option value="draft">Draft</option><option value="published">Published</option></select></label>
                      </div>
                      <CmsField label="Title" value={articleDraft.title} onChange={(value) => setArticleValue('title', value)} required />
                      <CmsImagePicker
                        label="Article cover image"
                        images={articleDraft.image ? [articleDraft.image] : []}
                        onFilesSelected={handleArticleImageChange}
                        onRemove={() => setArticleValue('image', '')}
                        busy={imageUploadBusy}
                        required={!articleDraft.image}
                      />
                      <CmsField label="Image alt text" value={articleDraft.alt} onChange={(value) => setArticleValue('alt', value)} required />
                      <CmsField label="Excerpt" type="textarea" rows={2} value={articleDraft.excerpt} onChange={(value) => setArticleValue('excerpt', value)} required />
                      <CmsField label="Article body" type="textarea" rows={8} value={articleDraft.body} onChange={(value) => setArticleValue('body', value)} required />
                      <button type="submit" disabled={cmsSaving || imageUploadBusy} className="w-full border border-black bg-black px-5 py-4 text-[10px] uppercase tracking-[0.22em] text-white disabled:opacity-50">{imageUploadBusy ? 'Uploading image' : cmsSaving ? 'Saving' : 'Save article'}</button>
                    </form>
                  </div>
                )}

                {adminTab === 'orders' && (
                  <section ref={adminOrdersRef} id="admin-orders" aria-label="Order management" className="scroll-mt-24">
                    <div className="mb-4 flex flex-wrap items-end justify-between gap-4 border-b border-[#D8D8D4] pb-3">
                      <div><p className="nav-label text-[#8A8A86]">Store operations</p><h2 className="font-display text-4xl">Orders</h2></div>
                      <div className="flex gap-2">
                        <button type="button" disabled={!orderCategoryCounts.to_ship} className="border border-[#D8D8D4] bg-white px-4 py-3 text-[10px] uppercase tracking-[0.16em] disabled:opacity-50" onClick={downloadReadyToShipCsv}>Export to CSV</button>
                        <button type="button" disabled={cmsSaving} className="border border-[#D8D8D4] bg-white px-4 py-3 text-[10px] uppercase tracking-[0.16em] disabled:opacity-50" onClick={expireReservations}>Expire reservations</button>
                        <button type="button" className="border border-[#D8D8D4] bg-white px-4 py-3 text-[10px] uppercase tracking-[0.16em]" onClick={refreshCms}>Refresh orders</button>
                      </div>
                    </div>
                    <div className="mb-4 flex flex-wrap gap-2">
                      <button type="button" aria-pressed={adminOrderStatusFilter === 'all'} className={`border px-3 py-2 text-[10px] uppercase tracking-[0.12em] ${adminOrderStatusFilter === 'all' ? 'border-black bg-black text-white' : 'border-[#D8D8D4] bg-white'}`} onClick={() => setAdminOrderStatusFilter('all')}>
                        Semua · {adminOrders.length}
                      </button>
                      {adminOrderFilters.map(({ id, label }) => (
                        <button key={id} type="button" aria-pressed={adminOrderStatusFilter === id} className={`border px-3 py-2 text-[10px] uppercase tracking-[0.12em] ${adminOrderStatusFilter === id ? 'border-black bg-black text-white' : 'border-[#D8D8D4] bg-white'}`} onClick={() => setAdminOrderStatusFilter(id)}>
                          {label} · {orderCategoryCounts[id]}
                        </button>
                      ))}
                    </div>
                    <label className="mb-4 block">
                      <span className="sr-only">Search CMS orders</span>
                      <input type="search" value={adminOrderQuery} onChange={(event) => setAdminOrderQuery(event.target.value)} placeholder="Search order, customer, email, or tracking number" className="w-full max-w-md border border-[#D8D8D4] bg-white px-3 py-3 text-sm outline-none focus:border-black" />
                    </label>
                    {adminOrders.length === 0 ? <p className="py-10 text-sm text-[#8A8A86]">No orders yet.</p> : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                          <thead><tr className="border-b border-[#D8D8D4] text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]"><th className="py-3 pr-4">Order</th><th className="py-3 pr-4">Customer</th><th className="py-3 pr-4">Delivery</th><th className="py-3 pr-4">Total</th><th className="py-3">Status</th></tr></thead>
                          <tbody>{filteredAdminOrders.map((order) => (
                            <Fragment key={order.id}>
                              <tr key={order.id} className="border-b border-[#D8D8D4] align-top">
                                <td className="py-4 pr-4">
                                  <p>{order.orderNumber}</p>
                                  <p className="mt-1 text-xs text-[#8A8A86]">{order.itemCount} line items</p>
                                  <button type="button" aria-expanded={expandedOrderId === order.id} className="mt-2 text-[10px] uppercase tracking-[0.16em] underline underline-offset-4" onClick={() => setExpandedOrderId(expandedOrderId === order.id ? null : order.id)}>
                                    {expandedOrderId === order.id ? 'Hide details' : 'View details'}
                                  </button>
                                </td>
                                <td className="py-4 pr-4"><p>{order.customerName}</p><p className="mt-1 text-xs text-[#8A8A86]">{order.customerEmail}</p></td>
                                <td className="py-4 pr-4"><p>{order.shippingCarrier || order.shippingMethod}{order.shippingService ? ` · ${order.shippingService}` : ''}</p><p className="mt-1 text-xs text-[#8A8A86]">{order.shippingAddress.city}, {order.shippingAddress.country}</p></td>
                                <td className="py-4 pr-4">{formatPrice(order.total, order.currencyCode || 'IDR')}</td>
                                <td className="py-4">
                                  <div className="mb-2 flex flex-wrap gap-1">
                                    <span className={`border px-2 py-1 text-[9px] uppercase tracking-[0.12em] ${order.paymentStatus === 'paid' ? 'border-[#287044]/30 bg-[#287044]/5 text-[#287044]' : ['failed', 'expired', 'cancelled'].includes(order.paymentStatus) ? 'border-[#B3261E]/30 bg-[#B3261E]/5 text-[#B3261E]' : 'border-[#9A6700]/30 bg-[#9A6700]/5 text-[#9A6700]'}`}>
                                      {order.paymentStatus}
                                    </span>
                                    <span className={`border px-2 py-1 text-[9px] uppercase tracking-[0.12em] ${order.shippingStatus === 'delivered' || order.fulfillmentStatus === 'delivered' ? 'border-[#287044]/30 bg-[#287044]/5 text-[#287044]' : ['picked_up', 'in_transit'].includes(order.shippingStatus) || order.fulfillmentStatus === 'shipped' ? 'border-[#315E8A]/30 bg-[#315E8A]/5 text-[#315E8A]' : 'border-[#D8D8D4] text-[#686864]'}`}>
                                      {order.shippingStatus ? formatTrackingStatus(order.shippingStatus) : formatAuditStatus(order.fulfillmentStatus)}
                                    </span>
                                    {order.shippingError && <span className="border border-[#B3261E]/30 bg-[#B3261E]/5 px-2 py-1 text-[9px] uppercase tracking-[0.12em] text-[#B3261E]">Resi gagal</span>}
                                  </div>
                                  <select
                                    aria-label={`Fulfillment status for ${order.orderNumber}`}
                                    value={order.fulfillmentStatus}
                                    onChange={(event) => {
                                      const nextStatus = event.target.value
                                      updateOrderStatus(order.id, nextStatus)
                                    }}
                                    className="border border-[#D8D8D4] bg-white px-2 py-2 text-xs"
                                  >
                                    <option value={order.fulfillmentStatus}>{order.fulfillmentStatus}</option>
                                    {({
                                      processing: ['packed'],
                                      packed: ['shipped'],
                                      shipped: ['delivered'],
                                      delivered: [],
                                      cancelled: [],
                                    })[order.fulfillmentStatus]?.map((status) => <option key={status} value={status}>{status}</option>)}
                                  </select>
                                  {order.paymentStatus === 'paid' && !order.trackingNumber && (
                                    <button type="button" disabled={cmsSaving} className="mt-2 block border border-black bg-black px-3 py-2 text-[9px] uppercase tracking-[0.12em] text-white disabled:opacity-50" onClick={() => retryShipment(order)}>Buat resi</button>
                                  )}
                                  {['pending', 'sandbox_pending'].includes(order.paymentStatus) && order.fulfillmentStatus === 'processing' && (
                                    <button type="button" disabled={cmsSaving} className="mt-2 block border border-[#B3261E]/30 px-3 py-2 text-[9px] uppercase tracking-[0.12em] text-[#B3261E] disabled:opacity-50" onClick={() => cancelUnpaidOrder(order)}>Batalkan</button>
                                  )}
                                  {order.canCancelPaid && (
                                    <button type="button" disabled={cmsSaving} className="mt-2 block border border-[#B3261E]/30 px-3 py-2 text-[9px] uppercase tracking-[0.12em] text-[#B3261E] disabled:opacity-50" onClick={() => cancelPaidOrder(order)}>
                                      Batalkan pesanan
                                    </button>
                                  )}
                                  {order.paymentStatus === 'paid' && <p className="mt-2 max-w-48 text-[10px] text-[#686864]">Pengembalian dana diproses manual di Midtrans.</p>}
                                </td>
                              </tr>
                              {expandedOrderId === order.id && (
                                <tr key={`${order.id}-details`} className="border-b border-[#D8D8D4]">
                                  <td colSpan={5} className="p-0">
                                    <div className="grid gap-6 bg-[#F7F7F5] p-5 md:grid-cols-4 md:p-6">
                                      <section aria-label="Customer and delivery details">
                                        <p className="nav-label mb-3 text-[#686864]">Customer & delivery</p>
                                        <p className="text-sm font-medium">{order.shippingAddress.name}</p>
                                        <p className="mt-1 text-sm">{order.shippingAddress.email}</p>
                                        <p className="mt-1 text-sm">{order.shippingAddress.phone}</p>
                                        <p className="mt-3 text-sm leading-relaxed text-[#686864]">{order.shippingAddress.address}<br />{order.shippingAddress.district}, {order.shippingAddress.city}, {order.shippingAddress.province} {order.shippingAddress.postalCode}<br />{order.shippingAddress.country}</p>
                                        <p className="mt-3 text-xs text-[#686864]">Placed {new Date(order.createdAt).toLocaleString('id-ID')}</p>
                                      </section>
                                      <section aria-label="Order items">
                                        <p className="nav-label mb-3 text-[#686864]">Items</p>
                                        <div className="divide-y divide-[#D8D8D4]">
                                          {Array.isArray(order.items) && order.items.length > 0 ? order.items.map((item, index) => (
                                            <div key={`${item.productId}-${item.size}-${index}`} className="flex items-start justify-between gap-4 py-2 text-sm">
                                              <div><p>{item.name}</p><p className="mt-1 text-xs text-[#686864]">Size {item.size} · Qty {item.quantity}</p></div>
                                              <p className="shrink-0">{formatPrice(item.unitPrice * item.quantity, order.currencyCode || 'IDR')}</p>
                                            </div>
                                          )) : <p className="py-2 text-sm text-[#686864]">Order items are unavailable. Refresh the CMS and try again.</p>}
                                        </div>
                                      </section>
                                      <section aria-label="Payment and totals">
                                        <p className="nav-label mb-3 text-[#686864]">Payment & totals</p>
                                        <div className="space-y-2 text-sm">
                                          <div className="flex justify-between gap-4"><span className="text-[#686864]">Method</span><span className="capitalize">{order.paymentMethod}</span></div>
                                          <div className="flex justify-between gap-4"><span className="text-[#686864]">Payment status</span><span>{order.paymentStatus}</span></div>
                                          {order.refundStatus && <div className="flex justify-between gap-4"><span className="text-[#686864]">Refund status</span><span>{order.refundStatus === 'pending_manual' ? 'Perlu diproses manual' : order.refundStatus}</span></div>}
                                          <div className="flex justify-between gap-4"><span className="text-[#686864]">Subtotal</span><span>{formatPrice(order.subtotal, order.currencyCode || 'IDR')}</span></div>
                                          <div className="flex justify-between gap-4"><span className="text-[#686864]">Shipping</span><span>{order.shipping === 0 ? 'Free' : formatPrice(order.shipping, order.currencyCode || 'IDR')}</span></div>
                                          <div className="flex justify-between gap-4 border-t border-[#D8D8D4] pt-2 font-medium"><span>Total</span><span>{formatPrice(order.total, order.currencyCode || 'IDR')}</span></div>
                                        </div>
                                      </section>
                                      <section aria-label="Shipment tracking">
                                        <p className="nav-label mb-3 text-[#686864]">Riwayat pengiriman</p>
                                        <div className="space-y-3">
                                          {order.trackingNumber && (
                                            <div className="space-y-2 border border-[#D8D8D4] bg-white p-3 text-sm">
                                              <p className="text-xs text-[#686864]">{order.shippingCarrier || 'Kurir'} · {order.shippingService || order.shippingMethod}</p>
                                              <div className="flex items-center justify-between gap-2">
                                                <span className="font-medium">{order.trackingNumber}</span>
                                                <button type="button" className="text-xs underline underline-offset-4" onClick={() => copyTrackingNumber(order.trackingNumber)}>Salin</button>
                                              </div>
                                              {order.trackingUrl && <a className="text-xs underline underline-offset-4" href={order.trackingUrl} target="_blank" rel="noreferrer">Lacak paket</a>}
                                              <p className="text-xs text-[#686864]">
                                                {formatTrackingStatus(order.shippingStatus)}
                                                {order.shippingStatusUpdatedAt ? ` · ${formatTrackingTime(order.shippingStatusUpdatedAt)}` : ''}
                                              </p>
                                            </div>
                                          )}
                                          {order.shippingError && <p role="alert" className="border border-[#B3261E]/30 bg-white p-3 text-xs text-[#B3261E]">{order.shippingError}</p>}
                                          {order.trackingNumber && (
                                            <>
                                              {order.shippingLastCheckedAt && (
                                                <p className="text-xs text-[#686864]">Pemeriksaan terakhir · {formatTrackingTime(order.shippingLastCheckedAt)}</p>
                                              )}
                                              <button
                                                type="button"
                                                disabled={adminTrackingLoadingId === String(order.id)}
                                                className="w-full border border-[#D8D8D4] bg-white px-3 py-3 text-[10px] uppercase tracking-[0.16em] disabled:opacity-50"
                                                onClick={() => refreshAdminTracking(order)}
                                              >
                                                {adminTrackingLoadingId === String(order.id) ? 'Memperbarui…' : 'Perbarui sekarang'}
                                              </button>
                                              {Array.isArray(order.trackingEvents) && order.trackingEvents.length > 0 ? (
                                                <ol className="space-y-3 border-l border-[#D8D8D4] pl-4">
                                                  {order.trackingEvents.map((event, index) => (
                                                    <li key={`${event.occurredAt}-${index}`} className="relative">
                                                      <span aria-hidden="true" className={`absolute -left-[21px] top-1 h-2 w-2 border ${index === 0 ? 'border-black bg-black' : 'border-[#B8B8B3] bg-[#F7F7F5]'}`} />
                                                      <p className="text-xs font-medium">{event.label || formatTrackingStatus(event.status)}</p>
                                                      {event.note && <p className="mt-1 text-xs text-[#686864]">{event.note}</p>}
                                                      <time className="mt-1 block text-[10px] text-[#686864]" dateTime={event.occurredAt}>{formatTrackingTime(event.occurredAt)}</time>
                                                    </li>
                                                  ))}
                                                </ol>
                                              ) : (
                                                <p className="text-xs text-[#686864]">Belum ada riwayat perjalanan paket.</p>
                                              )}
                                            </>
                                          )}
                                          {(() => {
                                            const draft = shipmentDraft[order.id] || {
                                              carrier: order.shippingCarrier || '',
                                              trackingNumber: order.trackingNumber || '',
                                              trackingUrl: order.trackingUrl || '',
                                            }
                                            return (
                                              <>
                                                <CmsField label="Carrier" value={draft.carrier} onChange={(carrier) => setShipmentDraft((current) => ({ ...current, [order.id]: { ...draft, carrier } }))} />
                                                <CmsField label="Tracking number" value={draft.trackingNumber} onChange={(trackingNumber) => setShipmentDraft((current) => ({ ...current, [order.id]: { ...draft, trackingNumber } }))} />
                                                <CmsField label="HTTPS tracking URL" type="url" value={draft.trackingUrl} onChange={(trackingUrl) => setShipmentDraft((current) => ({ ...current, [order.id]: { ...draft, trackingUrl } }))} />
                                                <button type="button" disabled={cmsSaving} className="w-full border border-black bg-black px-3 py-3 text-[10px] uppercase tracking-[0.16em] text-white disabled:opacity-50" onClick={() => saveShipment(order)}>Save tracking</button>
                                                {order.paymentStatus === 'paid' && !order.trackingNumber && (
                                                  <button type="button" disabled={cmsSaving} className="w-full border border-[#D8D8D4] bg-white px-3 py-3 text-[10px] uppercase tracking-[0.16em] disabled:opacity-50" onClick={() => markShipmentManually(order)}>Tandai dikirim manual</button>
                                                )}
                                                {order.trackingNumber && !order.shipmentEmailSentAt && (
                                                  <button type="button" disabled={cmsSaving} className="w-full border border-[#D8D8D4] bg-white px-3 py-3 text-[10px] uppercase tracking-[0.16em] disabled:opacity-50" onClick={() => resendShipmentEmail(order)}>Kirim ulang email resi</button>
                                                )}
                                              </>
                                            )
                                          })()}
                                        </div>
                                      </section>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          ))}</tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {adminTab === 'contact' && (
                  <section className="max-w-3xl" aria-label="Store contact settings">
                    <form className="space-y-5 border border-[#D8D8D4] bg-white p-5 md:p-7" onSubmit={saveContactDetails}>
                      <div className="border-b border-[#D8D8D4] pb-4">
                        <p className="nav-label text-[#686864]">Storefront footer</p>
                        <h2 className="font-display text-4xl">Contact details</h2>
                        <p className="mt-2 text-sm text-[#686864]">These demo values appear in the storefront footer. Replace them with real channels before launch.</p>
                      </div>
                      <div className="grid gap-5 sm:grid-cols-2">
                        <CmsField label="Customer care email" type="email" value={contactDraft.email} onChange={(value) => setContactDraft((draft) => ({ ...draft, email: value }))} required />
                        <CmsField label="WhatsApp number (include country code)" value={contactDraft.whatsapp} onChange={(value) => setContactDraft((draft) => ({ ...draft, whatsapp: value }))} required />
                        <CmsField label="Instagram profile URL" type="url" value={contactDraft.instagram} onChange={(value) => setContactDraft((draft) => ({ ...draft, instagram: value }))} required />
                        <CmsField label="Phone number (include country code)" type="tel" value={contactDraft.phone} onChange={(value) => setContactDraft((draft) => ({ ...draft, phone: value }))} required />
                      </div>
                      <button type="submit" disabled={cmsSaving} className="w-full border border-black bg-black px-5 py-4 text-[10px] uppercase tracking-[0.22em] text-white disabled:opacity-50">
                        {cmsSaving ? 'Saving' : 'Save contact details'}
                      </button>
                    </form>
                  </section>
                )}

                {adminTab === 'audit' && (
                  <AuditHistory orders={adminOrders} onViewOrder={viewOrderFromAudit} />
                )}
              </>
            )}
          </section>
        </motion.div>
      )
    }

    if (currentView === 'checkout') {
      return (
        <motion.div key="checkout" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
          <section className="mx-auto max-w-[1440px] px-4 pb-20 pt-28 md:px-8">
            <div className="grid gap-8 lg:grid-cols-[1.25fr_0.75fr]">
              <div className="space-y-8">
                <div className="flex items-center justify-between border-b border-[#D8D8D4] pb-5">
                  <div>
                    <p className="nav-label text-[#8A8A86]">Penyelesaian pesanan</p>
                    <h1 className="font-display text-5xl">AUREVÉ</h1>
                  </div>
                  <div aria-label="Tahap checkout" className="flex items-center gap-3 text-[10px] uppercase tracking-[0.16em] sm:gap-5 sm:text-[11px] sm:tracking-[0.2em]">
                    {['Informasi', 'Pengiriman', 'Pembayaran'].map((label, index) => (
                      <div key={label} aria-current={checkoutStep === index ? 'step' : undefined} className={`border-b-2 pb-2 transition-colors ${checkoutStep === index ? 'border-black font-medium text-black' : 'border-[#D8D8D4] text-[#686864]'}`}>
                        <span className="sm:hidden">{index + 1}</span>
                        <span className="hidden sm:inline">{label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <form
                  ref={checkoutFormRef}
                  className="rounded-none border border-[#D8D8D4] bg-white p-6 md:p-8"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (checkoutStep === 2) handlePlaceOrder()
                    else advanceCheckout()
                  }}
                >
                  {showSuccess ? (
                    <div className="space-y-8 py-8 text-center">
                      <div className="mx-auto flex h-14 w-14 items-center justify-center border border-black bg-black text-white">
                        <Check className="h-7 w-7" />
                      </div>
                      <div>
                        <p className="nav-label text-[#8A8A86]">Pesanan berhasil</p>
                        <h2 className="font-display text-5xl">Terima kasih.</h2>
                      </div>
                      <p className="mx-auto max-w-lg text-sm text-[#8A8A86]">
                        Nomor pesanan <strong className="text-black">{orderNumber}</strong>. Simpan nomor ini untuk melihat perkembangan pesanan dan pengiriman.
                      </p>
                      <div className="mx-auto max-w-lg border-y border-[#D8D8D4] py-4 text-left">
                        <div className="divide-y divide-[#D8D8D4]">
                          {summaryItems.map((item, index) => (
                            <div key={`${item.id}-${item.size}-${index}`} className="flex justify-between gap-4 py-3 text-sm">
                              <span>{item.name} · {item.size} · {item.quantity} pcs</span>
                              <span>{formatPrice(item.price * item.quantity)}</span>
                            </div>
                          ))}
                        </div>
                        <div className="mt-3 flex justify-between border-t border-[#D8D8D4] pt-3 text-sm font-medium">
                          <span>Total</span>
                          <span>{formatPrice(summaryTotal)}</span>
                        </div>
                      </div>
                      <p className="mx-auto max-w-lg text-sm leading-relaxed text-[#686864]">
                        Periksa email untuk pembaruan pesanan. Informasi resi akan tersedia setelah pesanan diserahkan kepada kurir.
                      </p>
                      <div className="flex flex-col justify-center gap-3 sm:flex-row">
                        {user && (
                          <button type="button" className="border border-[#D8D8D4] px-6 py-4 text-[11px] uppercase tracking-[0.24em]" onClick={() => { setCurrentView('orders'); setShowSuccess(false); }}>
                            Lihat pesanan
                          </button>
                        )}
                        <button type="button" className="border border-black bg-black px-6 py-4 text-[11px] uppercase tracking-[0.28em] text-white hover:bg-[#30302E]" onClick={() => { setCurrentView('home'); setShowSuccess(false); setCheckoutStep(0); }}>
                          Lanjut melihat koleksi
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {checkoutStep === 0 && (
                        <div className="space-y-6">
                          <div>
                            <p className="nav-label text-[#686864]">{user ? 'Akun Anda' : 'Checkout tamu'}</p>
                            <h2 className="font-display text-4xl">Informasi kontak</h2>
                            {!user && <p className="mt-2 text-sm text-[#686864]">Anda dapat menyelesaikan pesanan tanpa membuat akun. Informasi ini digunakan untuk pesanan dan pembaruan pengiriman.</p>}
                          </div>
                          <div className="grid gap-5 md:grid-cols-2">
                            <InputField label="Nama depan" name="firstName" autoComplete="given-name" value={checkoutForm.firstName} onChange={(value) => updateCheckoutField('firstName', value)} invalid={checkoutMissingFields.includes('contactName')} error={checkoutMissingFields.includes('contactName') ? checkoutShippingFieldMessages.contactName : ''} required />
                            <InputField label="Nama belakang" name="lastName" autoComplete="family-name" value={checkoutForm.lastName} onChange={(value) => updateCheckoutField('lastName', value)} invalid={checkoutMissingFields.includes('contactName')} error={checkoutMissingFields.includes('contactName') ? checkoutShippingFieldMessages.contactName : ''} required />
                            <div className="md:col-span-2"><InputField label="Alamat email" name="email" autoComplete="email" type="email" value={checkoutForm.email} onChange={(value) => updateCheckoutField('email', value)} invalid={checkoutMissingFields.includes('contactEmail')} error={checkoutMissingFields.includes('contactEmail') ? checkoutShippingFieldMessages.contactEmail : ''} required /></div>
                            <div className="md:col-span-2"><InputField label="Nomor telepon" name="phone" autoComplete="tel" type="tel" value={checkoutForm.phone} onChange={(value) => updateCheckoutField('phone', value)} invalid={checkoutMissingFields.includes('contactPhone')} error={checkoutMissingFields.includes('contactPhone') ? checkoutShippingFieldMessages.contactPhone : ''} required /></div>
                          </div>
                        </div>
                      )}

                      {checkoutStep === 1 && (
                        <div className="space-y-6">
                          <div>
                            <p className="nav-label text-[#8A8A86]">Pengiriman</p>
                            <h2 className="font-display text-4xl">Alamat tujuan</h2>
                          </div>
                          <div className="grid gap-5 md:grid-cols-2">
                            <div className="md:col-span-2"><TextAreaField label="Alamat jalan, nomor, RT/RW" name="address" autoComplete="street-address" value={checkoutForm.address} onChange={(value) => updateCheckoutField('address', value)} invalid={checkoutMissingFields.includes('address')} error={checkoutMissingFields.includes('address') ? checkoutShippingFieldMessages.address : ''} required /></div>
                            <InputField label="Kecamatan" name="district" value={checkoutForm.district} onChange={(value) => updateCheckoutField('district', value)} invalid={checkoutMissingFields.includes('district')} error={checkoutMissingFields.includes('district') ? checkoutShippingFieldMessages.district : ''} required />
                            <InputField label="Kota" name="city" autoComplete="address-level2" value={checkoutForm.city} onChange={(value) => updateCheckoutField('city', value)} invalid={checkoutMissingFields.includes('city')} error={checkoutMissingFields.includes('city') ? checkoutShippingFieldMessages.city : ''} required />
                            <InputField label="Provinsi" name="province" autoComplete="address-level1" value={checkoutForm.province} onChange={(value) => updateCheckoutField('province', value)} invalid={checkoutMissingFields.includes('province')} error={checkoutMissingFields.includes('province') ? checkoutShippingFieldMessages.province : ''} required />
                            <InputField label="Kode pos" name="postalCode" autoComplete="postal-code" value={checkoutForm.postalCode} onChange={(value) => updateCheckoutField('postalCode', value)} invalid={checkoutMissingFields.includes('postalCode')} error={checkoutMissingFields.includes('postalCode') ? checkoutShippingFieldMessages.postalCode : ''} required />
                            <div className="md:col-span-2"><InputField label="Negara" name="country" autoComplete="country-name" value={checkoutForm.country} onChange={(value) => updateCheckoutField('country', value)} invalid={checkoutMissingFields.includes('country')} error={checkoutMissingFields.includes('country') ? checkoutShippingFieldMessages.country : ''} required /></div>
                            <div className="space-y-3 md:col-span-2">
                              <p className="nav-label text-[#8A8A86]">Pilih layanan pengiriman</p>
                              {shippingRatesLoading ? (
                                <div role="status" aria-label="Memuat pilihan pengiriman" className="grid gap-3 sm:grid-cols-2">
                                  {[0, 1, 2, 3].map((skeleton) => (
                                    <div key={skeleton} className="animate-pulse border border-[#D8D8D4] bg-[#F7F7F5] p-4" aria-hidden="true">
                                      <div className="h-4 w-2/3 bg-[#E9E9E6]" />
                                      <div className="mt-3 h-3 w-1/3 bg-[#E9E9E6]" />
                                    </div>
                                  ))}
                                </div>
                              ) : shippingRatesDebouncing ? (
                                <p role="status" className="text-sm text-[#686864]">Tarif akan dimuat setelah alamat selesai diisi.</p>
                              ) : shippingRatesError ? (
                                <p role="alert" className="text-sm text-[#8A4038]">{shippingRatesError}</p>
                              ) : shippingRates.length === 0 ? (
                                <p className="text-sm text-[#686864]">Lengkapi alamat dan kode pos untuk melihat pilihan pengiriman.</p>
                              ) : (
                                <div className="grid gap-3 sm:grid-cols-2">
                                  {shippingRates.map((rate) => (
                                    <button key={rate.id} type="button" aria-pressed={selectedShippingRateId === rate.id} className={`border p-4 text-left focus-ring ${selectedShippingRateId === rate.id ? 'border-black bg-[#F7F7F5]' : 'border-[#D8D8D4] bg-white'}`} onClick={() => setSelectedShippingRateId(rate.id)}>
                                      <span className="flex items-start justify-between gap-3 text-sm font-medium">
                                        <span>{rate.courier} · {rate.service}</span>
                                        <span className="shrink-0">{rate.price === 0 ? 'Gratis' : formatPrice(rate.price)}</span>
                                      </span>
                                      <span className="mt-2 block text-xs text-[#686864]">Estimasi {rate.etd || 'belum tersedia'}</span>
                                      {cheapestShippingRate?.id === rate.id && shippingRates.length > 1 && (
                                        <span className="mt-3 inline-block border border-[#9A7B3F]/50 px-2 py-1 text-[9px] uppercase tracking-[0.16em] text-[#765D2E]">Paling hemat</span>
                                      )}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {shippingRates.length > 0 && (
                                <p className="text-xs text-[#686864]">
                                  {remainingForFreeShipping === 0
                                    ? 'Gratis ongkir standar berlaku untuk pesanan ini.'
                                    : `Belanja ${formatPrice(remainingForFreeShipping)} lagi untuk mendapat gratis ongkir standar.`}
                                </p>
                              )}
                              {shippingRates.length > 0 && !selectedShippingRate && (
                                <p role="status" className="text-xs text-[#686864]">Pilih layanan pengiriman untuk melanjutkan.</p>
                              )}
                              <button type="button" className="text-xs underline underline-offset-4 disabled:opacity-50" disabled={shippingRatesLoading} onClick={handleReloadShippingRates}>
                                Muat ulang tarif
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {checkoutStep === 2 && (
                        <div className="space-y-6">
                          <div>
                            <p className="nav-label text-[#8A8A86]">Pembayaran</p>
                            <h2 className="font-display text-4xl">Pembayaran aman</h2>
                          </div>
                          <div className="border border-[#D8D8D4] bg-[#F7F7F5] p-5">
                            <p className="text-sm font-medium">Pembayaran melalui Midtrans</p>
                            <p className="mt-2 text-sm text-[#8A8A86]">Anda akan diarahkan ke Midtrans untuk menyelesaikan pembayaran.</p>
                          </div>
                        </div>
                      )}

                      {checkoutError && <p role="alert" className="text-sm text-[#B3261E]">{checkoutError}</p>}
                      {checkoutMissingFields.length > 0 && (
                        <p role="status" className="text-sm text-[#8A4038]">Lengkapi {checkoutMissingFields.map(getShippingFieldLabel).join(' dan ')} untuk melanjutkan.</p>
                      )}

                      <div className="sticky bottom-0 z-10 -mx-6 mt-4 flex justify-between gap-4 border-t border-[#D8D8D4] bg-white px-6 py-4 md:-mx-8 md:px-8 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:px-0 lg:py-0">
                        <button type="button" className="border border-[#D8D8D4] px-5 py-3 text-[10px] uppercase tracking-[0.24em] disabled:opacity-30" disabled={checkoutStep === 0} onClick={() => setCheckoutStep((step) => step - 1)}>
                          Kembali
                        </button>
                        <button type="button" disabled={checkoutBusy || (checkoutStep === 1 && (shippingRatesLoading || shippingRatesDebouncing || !selectedShippingRate || Boolean(shippingRatesError)))} className="border border-black bg-black px-6 py-3 text-[10px] uppercase tracking-[0.24em] text-white hover:bg-[#30302E] disabled:opacity-50" onClick={checkoutStep === 2 ? handlePlaceOrder : advanceCheckout}>
                          {checkoutBusy ? 'Membuka pembayaran' : checkoutStep === 2 ? 'Bayar sekarang' : 'Lanjut'}
                        </button>
                      </div>
                      {checkoutStep === 2 && (
                        <p className="text-xs leading-relaxed text-[#686864]">
                          Informasi{' '}
                          <a className="underline underline-offset-4" href={`mailto:${contactDetails.email}?subject=Informasi%20pengiriman`}>pengiriman</a>
                          {' '}dan{' '}
                          <a className="underline underline-offset-4" href={`mailto:${contactDetails.email}?subject=Informasi%20retur`}>retur</a>
                          {' '}dapat ditanyakan kepada layanan pelanggan. Kebijakan retur belum dikonfigurasi untuk toko demo ini.
                        </p>
                      )}
                    </div>
                  )}
                </form>
              </div>

              <aside className="lg:sticky lg:top-28 lg:h-fit">
                <div className="border border-[#D8D8D4] bg-[#F7F7F5] p-6 md:p-8">
                  <button type="button" aria-expanded={checkoutSummaryOpen} className="mb-5 flex w-full items-center justify-between border-b border-[#D8D8D4] pb-4 text-left lg:hidden" onClick={() => setCheckoutSummaryOpen((open) => !open)}>
                    <span>
                      <span className="nav-label block text-[#8A8A86]">Ringkasan · {checkoutItemCount} item</span>
                      <span className="mt-1 block text-sm font-medium text-black">Total {formatPrice(summaryTotal)}</span>
                    </span>
                    <ChevronRight className={`h-4 w-4 transition-transform ${checkoutSummaryOpen ? 'rotate-90' : ''}`} />
                  </button>
                  <div className={`${checkoutSummaryOpen ? 'block' : 'hidden'} lg:block`}>
                    <div className="mb-6 hidden items-center justify-between border-b border-[#D8D8D4] pb-4 lg:flex">
                      <p className="nav-label text-[#8A8A86]">Ringkasan pesanan</p>
                      <span className="text-sm text-black">{checkoutItemCount} item</span>
                    </div>
                    <div className="space-y-4">
                    {summaryItems.map((item) => (
                      <div key={`${item.id}-${item.size}`} className="flex gap-4 border-b border-[#D8D8D4] pb-4">
                        <div className="h-20 w-16 overflow-hidden border border-[#D8D8D4] bg-white">
                          <ResponsiveImage src={productCatalog.find((product) => product.id === item.id)?.gallery[0]} alt={item.name} width={160} height={200} sizes="64px" className="h-full w-full object-cover" />
                        </div>
                        <div className="flex w-full flex-col justify-between">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-medium">{item.name}</p>
                              <p className="text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">Ukuran {item.size} · {item.quantity} pcs</p>
                            </div>
                            <p className="text-sm">{formatPrice(item.price * item.quantity)}</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-6 space-y-3 text-sm">
                    <div className="flex items-center justify-between"><span>Subtotal</span><span>{formatPrice(summarySubtotal)}</span></div>
                    <div className="flex items-center justify-between"><span>Pengiriman</span><span>{showSuccess ? summaryShipping === 0 ? 'Gratis' : formatPrice(summaryShipping || 0) : selectedShippingRate ? shipping === 0 ? 'Gratis' : formatPrice(shipping) : 'Pilih layanan'}</span></div>
                    <div className="flex items-center justify-between border-t border-[#D8D8D4] pt-3 text-base font-medium"><span>Total</span><span>{formatPrice(summaryTotal)}</span></div>
                  </div>
                  </div>
                </div>
              </aside>
            </div>
          </section>
        </motion.div>
      )
    }

    return (
      <motion.div key="home" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }}>
        <section className="relative h-[92vh] min-h-[680px] overflow-hidden">
          <ResponsiveImage src="https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=1600&q=80" alt="AUREVÉ editorial hero" width={1600} height={2000} sizes="100vw" loading="eager" fetchPriority="high" className="h-full w-full object-cover object-[50%_25%] md:object-[50%_30%]" />
          <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/30 to-black/40" />
          <div className="absolute inset-x-0 bottom-0 p-6 text-white md:p-12">
            <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduceMotion ? 0 : 0.24, delay: reduceMotion ? 0 : 0.15 }} className="max-w-xl">
              <p className="nav-label mb-4 text-white">Autumn / Winter 26</p>
              <h1 className="font-display text-6xl leading-[0.9] md:text-[7rem]">Quiet luxury in motion.</h1>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button type="button" className="inline-flex items-center gap-3 border border-white bg-white px-6 py-4 text-[11px] uppercase tracking-[0.26em] text-black transition-colors hover:bg-[#F7F7F5] focus-ring" onClick={() => openCollection('women')}>
                  Explore women <ArrowRight className="h-4 w-4" />
                </button>
                <button type="button" className="border border-white/70 bg-transparent px-6 py-4 text-[11px] uppercase tracking-[0.26em] text-white focus-ring" onClick={() => openCollection('men')}>
                  Explore men
                </button>
              </div>
            </motion.div>
          </div>
        </section>

        <section className="mx-auto max-w-[1400px] px-4 py-20 md:px-8">
          <div className="mb-8 flex items-end justify-between gap-4">
            <div>
              <p className="nav-label text-[#686864]">{bestSellingProducts.length ? 'Most purchased' : 'A considered selection'}</p>
              <h2 className="font-display text-5xl md:text-6xl">{bestSellingProducts.length ? 'Best sellers' : 'The AUREVÉ edit'}</h2>
            </div>
            <button type="button" className="hidden border border-[#D8D8D4] px-5 py-3 text-[10px] uppercase tracking-[0.24em] md:inline-flex" onClick={() => openCollection()}>
              Shop collection
            </button>
          </div>
          {wishlistError && <p role="alert" className="mb-4 text-sm text-[#B3261E]">{wishlistError}</p>}
          <div
            className="featured-products-grid grid gap-4"
            style={{
              '--mobile-columns': Math.min(featuredHomeProducts.length, 2),
              '--desktop-columns': Math.min(featuredHomeProducts.length, 4),
            }}
          >
            {featuredHomeProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                isSaved={wishlist.includes(product.id)}
                onToggleSaved={() => handleToggleFavorite(product.id)}
                onClick={() => openProduct(product)}
                onQuickAdd={() => handleQuickAdd(product)}
              />
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-[1400px] px-4 pb-20 md:px-8">
          <div className="mb-8 max-w-xl">
            <p className="nav-label text-[#686864]">Explore AUREVÉ</p>
            <h2 className="mt-3 font-display text-5xl md:text-6xl">Find your point of view.</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {homeCollections.map((collection) => (
              <button key={collection.mode} type="button" className="group relative aspect-[4/5] overflow-hidden bg-[#E9E7E2] text-left text-white" onClick={() => openCollection(collection.mode)}>
                <ResponsiveImage src={collection.product.gallery[0]} alt={`${collection.label} collection`} width={780} height={975} sizes="(max-width: 640px) 50vw, 33vw" className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105" />
                <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/10" />
                <span className="absolute inset-x-0 bottom-0 p-5 md:p-7">
                  <span className="nav-label text-white">Collection</span>
                  <span className="mt-2 block font-display text-4xl md:text-5xl">{collection.label}</span>
                  <span className="mt-2 block text-sm text-white">{collection.detail}</span>
                  <span className="mt-4 inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.2em]">Discover <ArrowRight className="h-3 w-3" /></span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="relative overflow-hidden border-t border-[#D8D8D4]">
          <ResponsiveImage src="https://images.unsplash.com/photo-1504593811423-6dd665756598?auto=format&fit=crop&w=1800&q=80" alt="AUREVÉ editorial campaign" width={1800} height={1200} sizes="100vw" className="h-[480px] w-full object-cover md:h-[780px]" />
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-5 bg-gradient-to-t from-black/70 to-transparent p-6 text-white md:p-12">
            <p className="nav-label text-white">Editorial</p>
            <h2 className="font-display text-5xl md:text-7xl">Material memory.</h2>
            <button type="button" className="inline-flex w-fit items-center gap-3 border border-white bg-white px-6 py-4 text-[11px] uppercase tracking-[0.26em] text-black focus-ring" onClick={() => openCollection()}>
              Discover the story <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      </motion.div>
    )
  }

  const isHeaderSolid = headerSolid || currentView !== 'home'
  const whatsappLink = `https://wa.me/${contactDetails.whatsapp.replace(/\D/g, '')}`
  const phoneLink = `tel:${contactDetails.phone.replace(/[^\d+]/g, '')}`
  const adminOrderFilters = [
    { id: 'unpaid', label: 'Belum dibayar' },
    { id: 'to_ship', label: 'Perlu dikirim' },
    { id: 'in_transit', label: 'Dalam pengiriman' },
    { id: 'delivered', label: 'Terkirim' },
    { id: 'cancelled', label: 'Dibatalkan' },
  ]
  const orderCategoryCounts = Object.fromEntries(adminOrderFilters.map(({ id }) => [
    id,
    adminOrders.filter((order) => getAdminOrderCategory(order) === id).length,
  ]))
  const filteredAdminOrders = adminOrders.filter((order) => (
    (adminOrderStatusFilter === 'all' || getAdminOrderCategory(order) === adminOrderStatusFilter)
    && [
      order.orderNumber,
      order.customerName,
      order.customerEmail,
      order.trackingNumber,
    ].filter(Boolean).join(' ').toLowerCase().includes(adminOrderQuery.toLowerCase())
  ))
  return (
    <MotionConfig
      transition={{ duration: reduceMotion ? 0 : 0.24 }}
      reducedMotion={reduceMotion ? 'always' : 'never'}
    >
    <div className="min-h-screen bg-[#F7F7F5] text-black">
      <a className="skip-link" href="#main-content">Lewati ke konten utama</a>
      <header className={`fixed inset-x-0 top-0 z-50 border-b border-transparent transition-all duration-200 ${isHeaderSolid ? 'border-[#D8D8D4] bg-white/95 text-black shadow-[0_10px_30px_rgba(0,0,0,0.04)] backdrop-blur-sm' : 'bg-transparent text-white'}`}>
        <div className="mx-auto flex h-20 max-w-[1440px] items-center gap-4 px-4 md:px-8">
          <button
            ref={mobileMenuButtonRef}
            type="button"
            className="flex h-11 w-11 items-center justify-center border border-transparent md:hidden"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Buka navigasi"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button type="button" className="font-display text-3xl leading-none md:hidden" onClick={navigateHome} aria-label="AUREVÉ home">
            AUREVÉ
          </button>

          <button type="button" className="hidden items-center gap-2 md:flex" onClick={navigateHome} aria-label="AUREVÉ home">
            <span className="font-display text-4xl leading-none">AUREVÉ</span>
          </button>

          <nav className="ml-auto hidden items-center justify-end gap-8 md:flex">
            {navItems.map((item) => (
              <button
                key={item}
                type="button"
                className={`text-[12px] font-semibold uppercase tracking-[0.2em] transition-colors ${isHeaderSolid ? 'text-black hover:text-[#686864]' : 'text-white hover:text-white'}`}
                onClick={() => { if (item === 'Journal') setCurrentView('journal'); else if (item === 'New In' || item === 'Women' || item === 'Men' || item === 'Accessories') openCollection(item === 'Men' ? 'men' : item === 'Women' ? 'women' : item === 'Accessories' ? 'accessories' : 'new'); else setCurrentView('home'); }}
              >
                {item}
              </button>
            ))}
          </nav>

          <div className="ml-1 flex items-center gap-3">
            <button type="button" className={`flex h-11 w-11 items-center justify-center border ${isHeaderSolid ? 'border-[#D8D8D4] bg-transparent text-black' : 'border-white/40 bg-transparent text-white'} focus-ring`} aria-label="Search" onClick={() => { setSearchQuery(''); setSearchOpen(true); }}>
              <Search className="h-4 w-4" />
            </button>
            <button type="button" className={`hidden h-10 w-10 items-center justify-center border md:flex ${isHeaderSolid ? 'border-[#D8D8D4] bg-transparent text-black' : 'border-white/40 bg-transparent text-white'} focus-ring`} aria-label={user ? `Account for ${user.name}` : 'Account'} onClick={() => { setAuthError(''); setAuthOpen(true); }}>
              <User className="h-4 w-4" />
            </button>
            <button type="button" className={`relative flex h-11 w-11 items-center justify-center border ${isHeaderSolid ? 'border-[#D8D8D4] bg-transparent text-black' : 'border-white/40 bg-transparent text-white'} focus-ring`} aria-label={`Buka bag, ${bagItemCount} item`} onClick={() => setCartOpen(true)}>
              <ShoppingBag className="h-4 w-4" />
              <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center bg-black px-1 text-[9px] text-white">{bagItemCount}</span>
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex="-1">{renderView()}</main>

      <footer className="border-t border-[#D8D8D4] bg-white">
        <div className="mx-auto grid max-w-[1440px] gap-10 px-4 py-12 md:grid-cols-[1fr_0.7fr_1fr] md:px-8 md:py-16">
          <div>
            <p className="nav-label text-[#686864]">AUREVÉ</p>
            <p className="mt-3 max-w-sm font-display text-3xl leading-tight">Considered pieces for modern living.</p>
          </div>
          <nav aria-label="Footer navigation">
            <p className="nav-label mb-4 text-[#686864]">Explore</p>
            <div className="flex flex-col items-start gap-3 text-sm">
              <button type="button" className="hover:text-[#686864]" onClick={() => openCollection()}>New In</button>
              <button type="button" className="hover:text-[#686864]" onClick={() => openCollection('women')}>Women</button>
              <button type="button" className="hover:text-[#686864]" onClick={() => setCurrentView('journal')}>Journal</button>
              <button type="button" className="hover:text-[#686864]" onClick={() => openCollection('accessories')}>Accessories</button>
            </div>
          </nav>
          <div>
            <p className="nav-label mb-4 text-[#686864]">Contact</p>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <a className="underline decoration-[#D8D8D4] underline-offset-4 hover:text-[#686864]" href={`mailto:${contactDetails.email}`}>Email · {contactDetails.email}</a>
              <a className="underline decoration-[#D8D8D4] underline-offset-4 hover:text-[#686864]" href={whatsappLink} target="_blank" rel="noreferrer">WhatsApp · {contactDetails.whatsapp}</a>
              <a className="underline decoration-[#D8D8D4] underline-offset-4 hover:text-[#686864]" href={contactDetails.instagram} target="_blank" rel="noreferrer">Instagram</a>
              <a className="underline decoration-[#D8D8D4] underline-offset-4 hover:text-[#686864]" href={phoneLink}>Phone · {contactDetails.phone}</a>
            </div>
            <p className="mt-4 text-[10px] uppercase tracking-[0.16em] text-[#8A8A86]">Demo contact details · update in CMS before launch</p>
          </div>
        </div>
        <div className="border-t border-[#D8D8D4]">
          <div className="mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-4 px-4 py-5 text-xs text-[#686864] sm:flex-row md:px-8">
            <span>Indonesia · IDR</span>
            <button type="button" className="font-display text-2xl text-black" onClick={navigateHome} aria-label="AUREVÉ home">AUREVÉ</button>
            <span>© AUREVÉ 2026</span>
          </div>
        </div>
      </footer>

      <AnimatePresence>
        {searchOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[140] bg-black/40 px-4 py-6 backdrop-blur-[2px]"
            onMouseDown={(event) => { if (event.target === event.currentTarget) setSearchOpen(false); }}
          >
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-labelledby="search-title"
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              onKeyDown={(event) => { if (event.key === 'Escape') setSearchOpen(false); }}
              className="mx-auto mt-10 max-h-[calc(100vh-5rem)] w-full max-w-3xl overflow-hidden border border-[#D8D8D4] bg-[#F7F7F5]"
            >
              <div className="flex items-center gap-4 border-b border-[#D8D8D4] px-5 py-4 md:px-7">
                <Search className="h-5 w-5 shrink-0 text-[#686864]" />
                <label id="search-title" htmlFor="store-search" className="sr-only">Search products and journal</label>
                <input
                  id="store-search"
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search products, materials, journal..."
                  className="min-w-0 flex-1 bg-transparent py-2 text-base text-black outline-none placeholder:text-[#8A8A86] md:text-lg"
                />
                <button type="button" className="flex h-9 w-9 shrink-0 items-center justify-center border border-[#D8D8D4] bg-white" aria-label="Close search" onClick={() => setSearchOpen(false)}>
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="max-h-[calc(100vh-11rem)] space-y-6 overflow-y-auto p-5 md:p-7">
                {searchProducts.length > 0 && (
                  <section aria-label="Product search results">
                    <p className="nav-label mb-3 text-[#686864]">Products</p>
                    <div className="divide-y divide-[#D8D8D4]">
                      {searchProducts.map((product) => (
                        <button
                          key={product.id}
                          type="button"
                          className="flex w-full items-center gap-4 py-3 text-left hover:bg-white"
                          onClick={() => { openProduct(product); setSearchOpen(false); }}
                        >
                          <ResponsiveImage src={product.gallery[0]} alt="" width={120} height={160} sizes="48px" className="h-16 w-12 shrink-0 object-cover" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{product.name}</span>
                            <span className="mt-1 block text-xs text-[#686864]">{product.category} · {product.color}</span>
                          </span>
                          <span className="shrink-0 text-xs">{formatPrice(product.price)}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {searchArticles.length > 0 && (
                  <section aria-label="Journal search results">
                    <p className="nav-label mb-3 text-[#686864]">Journal</p>
                    <div className="divide-y divide-[#D8D8D4]">
                      {searchArticles.map((article) => (
                        <button
                          key={article.id}
                          type="button"
                          className="flex w-full items-center gap-4 py-3 text-left hover:bg-white"
                          onClick={() => { setSelectedArticle(article); setCurrentView('article'); setSearchOpen(false); }}
                        >
                          <ResponsiveImage src={article.image} alt="" width={120} height={160} sizes="48px" className="h-16 w-12 shrink-0 object-cover" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{article.title}</span>
                            <span className="mt-1 block text-xs text-[#686864]">{article.category}</span>
                          </span>
                          <ArrowRight className="h-4 w-4 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {normalizedSearchQuery && searchProducts.length === 0 && searchArticles.length === 0 && (
                  <p role="status" className="py-8 text-center text-sm text-[#686864]">No results found for “{searchQuery.trim()}”.</p>
                )}
              </div>
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            id="mobile-navigation"
            ref={mobileMenuPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigasi seluler"
            tabIndex="-1"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, pointerEvents: 'none' }}
            className="fixed inset-0 z-[100] bg-[#F7F7F5] md:hidden"
            onKeyDown={(event) => { if (event.key === 'Escape') closeMobileMenu() }}
          >
            <div className="flex items-center justify-between border-b border-[#D8D8D4] px-4 py-5">
              <button type="button" className="font-display text-3xl" onClick={navigateHome} aria-label="AUREVÉ home">AUREVÉ</button>
              <button type="button" className="flex h-11 w-11 items-center justify-center border border-[#D8D8D4]" aria-label="Tutup navigasi" onClick={closeMobileMenu}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex h-[calc(100%-80px)] flex-col justify-between p-6">
              <div className="space-y-5">
                {navItems.map((item) => (
                  <button key={item} type="button" className="block min-h-11 w-full border-b border-[#D8D8D4] py-3 text-left text-2xl font-display" onClick={() => { if (item === 'Journal') setCurrentView('journal'); else if (item === 'New In' || item === 'Women' || item === 'Men' || item === 'Accessories') openCollection(item === 'Men' ? 'men' : item === 'Women' ? 'women' : item === 'Accessories' ? 'accessories' : 'new'); else setCurrentView('home'); closeMobileMenu(); }}>
                    {item}
                  </button>
                ))}
              </div>
              <button type="button" className="min-h-11 border border-black bg-black px-5 py-4 text-[10px] uppercase tracking-[0.26em] text-white" onClick={() => { setAuthOpen(true); closeMobileMenu(); }}>
                Login / Register
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {authOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[110] flex items-end justify-center bg-black/40 backdrop-blur-[2px] md:items-center md:p-4">
            <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }} className="relative mx-auto max-h-[90vh] w-full max-w-[560px] overflow-y-auto border border-[#D8D8D4] bg-[#F7F7F5] p-6">
              <div className="mb-6 flex items-center justify-between">
                <div>
                  <p className="nav-label text-[#8A8A86]">Account</p>
                  <h3 className="font-display text-4xl">{authMode === 'reset' ? 'Reset password' : authMode === 'forgot' ? 'Forgot password' : user ? 'Your account' : authMode === 'register' ? 'Create account' : 'Welcome back'}</h3>
                </div>
                <button type="button" className="flex h-10 w-10 items-center justify-center border border-[#D8D8D4] bg-white" onClick={() => setAuthOpen(false)}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              {user && authMode !== 'reset' && authMode !== 'forgot' ? (
                <div className="space-y-5">
                  <p className="text-sm">Signed in as <strong>{user.email}</strong></p>
                  <div className="flex flex-wrap gap-3">
                    {user.role === 'customer' && <button type="button" className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.24em]" onClick={() => { setCurrentView('favorites'); setAuthOpen(false); }}>
                      Favorites
                    </button>}
                    {user.role === 'customer' && <button type="button" className="border border-[#D8D8D4] bg-white px-5 py-3 text-[10px] uppercase tracking-[0.24em]" onClick={() => { setCurrentView('orders'); setAuthOpen(false); }}>
                      Order history
                    </button>}
                  </div>
                  <button type="button" className="border border-black bg-black px-5 py-3 text-[10px] uppercase tracking-[0.24em] text-white" onClick={handleLogout}>
                    Sign out
                  </button>
                </div>
              ) : (
                <form className="space-y-5" onSubmit={handleAuthSubmit}>
                  <div className="space-y-4">
                    {authMode === 'register' && (
                      <InputField label="Full name" value={authForm.name} onChange={(value) => setAuthForm((form) => ({ ...form, name: value }))} required autoComplete="name" />
                    )}
                    {(authMode === 'login' || authMode === 'register' || authMode === 'forgot') && (
                      <InputField label="Email address" type="email" value={authForm.email} onChange={(value) => setAuthForm((form) => ({ ...form, email: value }))} required autoComplete="email" />
                    )}
                    {(authMode === 'login' || authMode === 'register') && (
                      <InputField label="Password" type="password" value={authForm.password} onChange={(value) => setAuthForm((form) => ({ ...form, password: value }))} required autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} />
                    )}
                    {authMode === 'reset' && (
                      <>
                        <InputField label="New password" type="password" value={authForm.password} onChange={(value) => setAuthForm((form) => ({ ...form, password: value }))} autoComplete="new-password" />
                        <InputField label="Confirm new password" type="password" value={authForm.confirmPassword} onChange={(value) => setAuthForm((form) => ({ ...form, confirmPassword: value }))} autoComplete="new-password" />
                      </>
                    )}
                  </div>
                  {authError && (authMode === 'login' || authMode === 'register') && <p role="alert" className="text-sm text-[#B3261E]">{authError}</p>}
                  {authNotice && <p role="status" className="text-sm text-[#5F5F5B]">{authNotice}</p>}
                  <button type="submit" disabled={authBusy} className="w-full border border-black bg-black px-5 py-4 text-[10px] uppercase tracking-[0.24em] text-white disabled:opacity-50">
                    {authBusy ? 'Please wait' : authMode === 'register' ? 'Create account' : authMode === 'forgot' ? 'Send reset link' : authMode === 'reset' ? 'Update password' : 'Sign in'}
                  </button>
                  {authMode === 'login' && (
                    <button type="button" className="w-full py-1 text-[10px] uppercase tracking-[0.2em] text-[#8A8A86]" onClick={() => { setAuthMode('forgot'); setAuthError(''); setAuthNotice(''); }}>
                      Forgot password?
                    </button>
                  )}
                  {(authMode === 'forgot' || authMode === 'reset') && (
                    <button type="button" className="w-full py-2 text-[10px] uppercase tracking-[0.2em] text-[#8A8A86]" onClick={() => { if (authMode === 'reset') setAuthForm((form) => ({ ...form, password: '', confirmPassword: '' })); setAuthMode('login'); setAuthError(''); setAuthNotice(''); }}>
                      Back to sign in
                    </button>
                  )}
                  {(authMode === 'login' || authMode === 'register') && (
                    <button type="button" className="w-full py-2 text-[10px] uppercase tracking-[0.2em] text-[#8A8A86]" onClick={() => { setAuthMode(authMode === 'register' ? 'login' : 'register'); setAuthError(''); setAuthNotice(''); }}>
                      {authMode === 'register' ? 'Already have an account? Sign in' : 'New to AUREVÉ? Create an account'}
                    </button>
                  )}
                </form>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {filtersOpen && (
          <motion.aside initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }} className="fixed right-0 top-0 z-[120] flex h-screen w-full max-w-md flex-col overflow-y-auto border-l border-[#D8D8D4] bg-[#F7F7F5] p-6">
            <div className="mb-6 flex items-center justify-between border-b border-[#D8D8D4] pb-4">
              <div>
                <p className="nav-label text-[#8A8A86]">Refine</p>
                <h3 className="font-display text-4xl">Filters</h3>
              </div>
              <button type="button" className="flex h-10 w-10 items-center justify-center border border-[#D8D8D4] bg-white" onClick={() => setFiltersOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-6">
              <div>
                <p className="nav-label text-[#8A8A86]">Category</p>
                <div className="mt-3 space-y-2">
                  {activeFilterOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setSelectedFilter(option)}
                      className={`flex w-full items-center justify-between border px-4 py-3 text-left text-sm ${selectedFilter === option ? 'border-black bg-black text-white' : 'border-[#D8D8D4] bg-white text-black'}`}
                    >
                      <span>{option}</span>
                      {selectedFilter === option && <Check className="h-4 w-4" />}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="nav-label text-[#8A8A86]">Price</p>
                <select value={priceFilter} onChange={(event) => setPriceFilter(event.target.value)} className="mt-3 w-full border border-[#D8D8D4] bg-white px-4 py-3 text-sm focus-ring">
                  <option value="all">All prices</option>
                  <option value="under-3m">Under Rp3.000.000</option>
                  <option value="3m-6m">Rp3.000.000–Rp5.999.999</option>
                  <option value="6m-9m">Rp6.000.000–Rp9.000.000</option>
                  <option value="over-9m">Over Rp9.000.000</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-[#D8D8D4] pt-5">
                <button type="button" className="text-xs uppercase tracking-[0.18em] underline underline-offset-4" onClick={() => { setSelectedFilter('All'); setPriceFilter('all'); }}>
                  Clear filters
                </button>
                <button type="button" className="border border-black bg-black px-5 py-3 text-[10px] uppercase tracking-[0.2em] text-white" onClick={() => setFiltersOpen(false)}>
                  Show {filteredProducts.length} {filteredProducts.length === 1 ? 'piece' : 'pieces'}
                </button>
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {quickAddProduct && (
          <motion.div
            className="fixed inset-0 z-[125] flex items-end justify-center bg-black/45 p-4 md:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setQuickAddProduct(null)
                setQuickAddSize('')
              }
            }}
          >
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-labelledby="quick-add-title"
              className="w-full max-w-md border border-[#D8D8D4] bg-[#F7F7F5] p-5"
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 20, opacity: 0 }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setQuickAddProduct(null)
                  setQuickAddSize('')
                }
              }}
            >
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <p className="nav-label text-[#686864]">Pilih ukuran</p>
                  <h2 id="quick-add-title" className="mt-1 font-display text-3xl">{quickAddProduct.name}</h2>
                </div>
                <button
                  type="button"
                  className="flex h-11 w-11 shrink-0 items-center justify-center border border-[#D8D8D4] bg-white"
                  aria-label="Tutup pilih ukuran"
                  onClick={() => { setQuickAddProduct(null); setQuickAddSize('') }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {quickAddProduct.sizes.map((size) => {
                  const availability = quickAddProduct.stockBySize?.[size] ?? 'out'
                  const isOut = availability === 'out'
                  return (
                    <button
                      key={size}
                      type="button"
                      disabled={isOut}
                      aria-pressed={quickAddSize === size}
                      aria-label={`${size}, ${isOut ? 'Habis' : availability === 'low' ? 'Tersisa sedikit' : 'Tersedia'}`}
                      className={`flex min-h-14 flex-col items-center justify-center gap-1 border px-2 py-2 text-xs uppercase tracking-[0.14em] disabled:cursor-not-allowed ${
                        quickAddSize === size ? 'border-black bg-black text-white' : 'border-[#D8D8D4] bg-white text-black disabled:text-[#686864]'
                      }`}
                      onClick={() => setQuickAddSize(size)}
                    >
                      <span>{size}</span>
                      <span className="text-xs normal-case tracking-normal">
                        {isOut ? 'Habis' : availability === 'low' ? 'Tersisa sedikit' : 'Tersedia'}
                      </span>
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                className="mt-4 min-h-11 w-full border border-black bg-black px-5 py-3 text-xs uppercase tracking-[0.2em] text-white disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!quickAddSize}
                onClick={addQuickAddProductToBag}
              >
                Tambahkan ke bag
              </button>
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {cartOpen && (
          <motion.aside initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: reduceMotion ? 0 : 0.24, ease: 'easeOut' }} className="fixed right-0 top-0 z-[130] flex h-[100dvh] w-[min(88vw,24rem)] flex-col overflow-hidden border-l border-[#D8D8D4] bg-[#F7F7F5] p-5 sm:p-6 md:w-full">
            <div className="mb-6 flex items-center justify-between border-b border-[#D8D8D4] pb-4">
              <div>
                <p className="nav-label text-[#8A8A86]">Bag Anda</p>
                <h3 className="font-display text-4xl">{bagItemCount} item</h3>
              </div>
              <button type="button" aria-label="Tutup bag" className="flex h-10 w-10 items-center justify-center border border-[#D8D8D4] bg-white focus-ring" onClick={() => setCartOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {bagNotice && <p role="status" className="mb-4 border border-[#D8D8D4] bg-white px-3 py-2 text-sm text-[#4B4B47]">{bagNotice}</p>}

            {bag.length === 0 ? (
              <div className="flex h-[calc(100%-90px)] flex-col items-center justify-center gap-6 text-center">
                <div className="flex h-16 w-16 items-center justify-center border border-[#D8D8D4] bg-white">
                  <ShoppingBag className="h-6 w-6" />
                </div>
                <div>
                  <p className="font-display text-4xl">Bag Anda masih kosong</p>
                  <p className="mt-2 text-sm text-[#8A8A86]">Lihat pilihan dari koleksi AUREVÉ.</p>
                </div>
                <button type="button" className="border border-black bg-black px-6 py-4 text-[10px] uppercase tracking-[0.26em] text-white focus-ring" onClick={() => { setCartOpen(false); openCollection(); }}>
                  Lihat koleksi
                </button>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col justify-between">
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
                  {bag.map((item) => (
                    <div key={`${item.id}-${item.size}`} className="flex gap-4 border-b border-[#D8D8D4] pb-4">
                      <div className="h-28 w-24 overflow-hidden border border-[#D8D8D4] bg-white">
                        <ResponsiveImage src={productCatalog.find((product) => product.id === item.id)?.gallery[0] || '/placeholder.png'} alt={item.name} width={240} height={300} sizes="(max-width: 640px) 96px, 120px" className="h-full w-full object-cover" />
                      </div>
                      <div className="flex w-full flex-col justify-between gap-2">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-sm font-medium">{item.name}</p>
                            <p className="mt-1 text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">Ukuran {item.size}</p>
                          </div>
                          <button type="button" className="text-[10px] uppercase tracking-[0.18em] text-[#686864] underline underline-offset-4 hover:text-black focus-ring" aria-label={`Hapus ${item.name} dari bag`} onClick={() => setBag((current) => current.filter((bagItem) => !(bagItem.id === item.id && bagItem.size === item.size)))}>Hapus</button>
                        </div>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2 border border-[#D8D8D4] bg-white">
                            <button type="button" className="flex h-8 w-8 items-center justify-center"                             aria-label={`Kurangi jumlah ${item.name}`} onClick={() => setBag((current) => current.flatMap((bagItem) => {
                              if (bagItem.id !== item.id || bagItem.size !== item.size) return [bagItem]
                              return bagItem.quantity > 1 ? [{ ...bagItem, quantity: bagItem.quantity - 1 }] : []
                            }))}>
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="min-w-6 text-center text-xs">{item.quantity}</span>
                            <button
                              type="button"
                              className="flex h-8 w-8 items-center justify-center disabled:cursor-not-allowed disabled:opacity-30"
                              disabled={getAvailabilityLimit(productCatalog.find((product) => product.id === item.id)?.stockBySize?.[item.size]) <= item.quantity}
                              aria-label={`Tambah jumlah ${item.name}`}
                              onClick={() => setBag((current) => current.map((bagItem) => {
                                if (bagItem.id !== item.id || bagItem.size !== item.size) return bagItem
                                const available = getAvailabilityLimit(productCatalog.find((product) => product.id === item.id)?.stockBySize?.[item.size])
                                return bagItem.quantity < available ? { ...bagItem, quantity: bagItem.quantity + 1 } : bagItem
                              }))}
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                          <p className="text-sm">{formatPrice(item.price * item.quantity)}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="shrink-0 border-t border-[#D8D8D4] bg-[#F7F7F5] pb-[env(safe-area-inset-bottom)] pt-4">
                  <div className="mb-3 flex items-center justify-between text-sm"><span>Subtotal</span><span>{formatPrice(subtotal)}</span></div>
                  <div className="mb-4 flex items-center justify-between border-t border-[#D8D8D4] pt-3 text-base font-medium"><span>Total sementara</span><span>{formatPrice(subtotal)}</span></div>
                  {remainingForFreeShipping > 0 && (
                    <p className="mb-3 text-xs text-[#686864]">Belanja {formatPrice(remainingForFreeShipping)} lagi untuk mendapat gratis ongkir standar.</p>
                  )}
                  <button type="button" className="sticky bottom-0 w-full border border-black bg-black px-6 py-4 text-[10px] uppercase tracking-[0.24em] text-white focus-ring" onClick={() => { setCartOpen(false); setCurrentView('checkout'); }}>
                    Lanjut ke checkout
                  </button>
                </div>
              </div>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  )
}

function ProductCard({ product, onClick, onQuickAdd, isSaved = false, onToggleSaved }) {
  const [imageLoaded, setImageLoaded] = useState(false)

  return (
    <div className="group relative overflow-hidden border border-[#D8D8D4] bg-[#F7F7F5]">
      <div className="relative overflow-hidden bg-[#F7F7F5]">
        {!imageLoaded && <div className="absolute inset-0 animate-pulse bg-[#F7F7F5]" />}
        <button type="button" onClick={onClick} className="block w-full overflow-hidden text-left">
          <ResponsiveImage src={product.gallery[0]} alt={product.name} width={900} height={1200} sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" className={`h-[360px] w-full object-cover transition duration-200 ease-out group-hover:scale-110 group-hover:brightness-[0.98] ${imageLoaded ? 'opacity-100' : 'opacity-0'}`} onLoad={() => setImageLoaded(true)} />
        </button>
        <div className="absolute inset-x-0 bottom-0 flex translate-y-0 items-center justify-center bg-black/70 p-0 text-white opacity-100 md:translate-y-2 md:opacity-0 md:transition md:duration-200 md:group-hover:translate-y-0 md:group-hover:opacity-100 md:group-focus-within:translate-y-0 md:group-focus-within:opacity-100">
          <button type="button" className="flex min-h-11 w-full items-center justify-center gap-2 px-4 text-xs uppercase tracking-[0.2em]" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onQuickAdd(); }}>
            Quick add <ArrowRight aria-hidden="true" className="pointer-events-none h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="nav-label text-[#8A8A86]">{product.category}</p>
            <button type="button" onClick={onClick} className="mt-1 block text-left text-xl font-medium leading-none hover:text-[#8A8A86]">
              {product.name}
            </button>
          </div>
          {SHOW_WISHLIST && (
            <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center border border-[#D8D8D4] bg-white" aria-label={`${isSaved ? 'Remove' : 'Save'} ${product.name}`} aria-pressed={isSaved} onClick={onToggleSaved}>
              <Heart className={`h-4 w-4 shrink-0 ${isSaved ? 'fill-black' : ''}`} />
            </button>
          )}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-sm">{formatPrice(product.price)}</span>
          <span className="text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">{product.color}</span>
        </div>
      </div>
    </div>
  )
}

function AccordionItem({ title, content, isOpen, onToggle }) {
  return (
    <div className="border-t border-[#D8D8D4] pt-3">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between py-2 text-left"
        aria-expanded={isOpen}
        aria-controls={`accordion-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
        onClick={onToggle}
      >
        <span className="text-sm uppercase tracking-[0.18em] text-black">{title}</span>
        <span className="flex h-7 w-7 items-center justify-center border border-[#D8D8D4] bg-white">
          {isOpen ? <Minus className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div id={`accordion-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: 'easeOut' }} className="overflow-hidden">
            <p className="pb-2 pt-3 text-sm leading-relaxed text-[#8A8A86]">{content}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function InputField({ label, name = '', type = 'text', value, onChange, required = false, autoComplete, invalid = false, error = '' }) {
  return (
    <label className="block">
      <span className="mb-2 block text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">{label}</span>
      <input
        name={name}
        type={type}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        onInput={(event) => onChange?.(event.target.value)}
        onBlur={(event) => onChange?.(event.target.value)}
        required={required}
        autoComplete={autoComplete}
        aria-invalid={invalid || Boolean(error)}
        className={`w-full border-b bg-transparent px-0 py-3 text-sm text-black outline-none placeholder:text-[#8A8A86] focus:border-black ${invalid || error ? 'border-[#B3261E]' : 'border-[#D8D8D4]'}`}
        placeholder=""
      />
      {error && <span role="alert" className="mt-2 block text-xs text-[#B3261E]">{error}</span>}
    </label>
  )
}

function TextAreaField({ label, name = '', value, onChange, required = false, autoComplete = 'off', invalid = false, error = '' }) {
  return (
    <label className="block">
      <span className="mb-2 block text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">{label}</span>
      <textarea
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onInput={(event) => onChange(event.target.value)}
        onBlur={(event) => onChange(event.target.value)}
        required={required}
        autoComplete={autoComplete}
        aria-invalid={invalid || Boolean(error)}
        rows={3}
        className={`w-full resize-y border-b bg-transparent px-0 py-3 text-sm text-black outline-none placeholder:text-[#8A8A86] focus:border-black ${invalid || error ? 'border-[#B3261E]' : 'border-[#D8D8D4]'}`}
      />
      {error && <span role="alert" className="mt-2 block text-xs text-[#B3261E]">{error}</span>}
    </label>
  )
}

function CmsImagePicker({ label, images, onFilesSelected, onRemove, busy, multiple = false, required = false }) {
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="mb-2 block text-[10px] uppercase tracking-[0.18em] text-[#686864]">{label}</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple={multiple}
          required={required}
          disabled={busy}
          onChange={onFilesSelected}
          className="block w-full border border-[#D8D8D4] bg-[#F7F7F5] text-sm file:mr-4 file:border-0 file:bg-black file:px-4 file:py-3 file:text-[10px] file:uppercase file:tracking-[0.16em] file:text-white disabled:opacity-50"
        />
      </label>
      <p className="text-xs leading-relaxed text-[#686864]">
        JPG, PNG, WEBP, or GIF. Maximum 8 MB per file{multiple ? '; up to 5 images.' : '.'}
      </p>
      {busy && <p role="status" className="text-xs text-[#686864]">Uploading image…</p>}
      {images.length > 0 && (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {images.map((image, index) => (
            <div key={`${image}-${index}`} className="relative aspect-square overflow-hidden border border-[#D8D8D4] bg-[#F7F7F5]">
              <ResponsiveImage src={image} alt={`${label} preview ${index + 1}`} width={320} height={320} sizes="(max-width: 640px) 50vw, 160px" className="h-full w-full object-cover" />
              <button type="button" className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center bg-black text-white" aria-label={`Remove image ${index + 1}`} onClick={() => onRemove(index)}>
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function CmsField({ label, value, onChange, type = 'text', required = false, rows = 4 }) {
  const fieldClassName = 'w-full border border-[#D8D8D4] bg-[#F7F7F5] px-3 py-3 text-sm text-black outline-none focus:border-black'
  return (
    <label className="block">
      <span className="mb-2 block text-[10px] uppercase tracking-[0.18em] text-[#8A8A86]">{label}</span>
      {type === 'textarea' ? (
        <textarea value={value} onChange={(event) => onChange(event.target.value)} required={required} rows={rows} className={`${fieldClassName} resize-y`} />
      ) : (
        <input type={type} value={value} onChange={(event) => onChange(event.target.value)} required={required} min={type === 'number' ? 1 : undefined} className={fieldClassName} />
      )}
    </label>
  )
}

export default App
