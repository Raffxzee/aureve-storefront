import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatAuditAction,
  formatAuditActor,
  getAuditDateKey,
  formatAuditStatus,
  formatAuditSummary,
  formatAuditTime,
  groupAuditLogsByOrder,
} from '../src/auditFormat.js'

test('audit actions have readable labels, tones, and icon names', () => {
  const expectedActions = {
    status_changed: ['Status pesanan diubah', 'neutral'],
    shipment_created: ['Resi dibuat otomatis', 'success'],
    shipment_creation_failed: ['Gagal membuat resi', 'danger'],
    shipment_email_sent: ['Email resi terkirim', 'success'],
    shipment_email_failed: ['Email resi gagal dikirim', 'danger'],
    delivery_email_sent: ['Email pesanan sampai terkirim', 'success'],
    delivery_email_failed: ['Email pesanan sampai gagal dikirim', 'danger'],
    shipping_status_changed: ['Status pengiriman diperbarui', 'neutral'],
    shipping_tracking_failed: ['Gagal memeriksa status pengiriman', 'danger'],
    shipment_tracking_updated: ['Nomor resi diubah manual', 'warning'],
    stock_adjusted: ['Stok disesuaikan', 'neutral'],
    payment_status_changed: ['Status pembayaran diperbarui', 'neutral'],
    payment_initialization_failed: ['Gagal memulai pembayaran', 'danger'],
    expired: ['Reservasi pesanan kedaluwarsa', 'warning'],
    uploaded: ['Gambar diunggah', 'neutral'],
    created: ['Item dibuat', 'success'],
    updated: ['Informasi diperbarui', 'neutral'],
    activated: ['Produk diaktifkan', 'success'],
    deactivated: ['Produk disembunyikan', 'warning'],
    deleted: ['Item dihapus', 'danger'],
    cancelled: ['Pesanan dibatalkan', 'warning'],
    order_cancelled_paid: ['Pesanan lunas dibatalkan', 'warning'],
  }

  for (const [action, [label, tone]] of Object.entries(expectedActions)) {
    const result = formatAuditAction(action)
    assert.equal(result.label, label)
    assert.equal(result.tone, tone)
    assert.equal(typeof result.icon, 'string')
  }
  assert.deepEqual(formatAuditAction('FUTURE_event'), {
    label: 'future event',
    tone: 'neutral',
    icon: 'CircleHelp',
  })
  assert.equal(formatAuditAction('__proto__').tone, 'neutral')
})

test('audit statuses are localized for order, payment, and shipment contexts', () => {
  assert.equal(formatAuditStatus('packed'), 'Dikemas')
  assert.equal(formatAuditStatus('shipped'), 'Dikirim')
  assert.equal(formatAuditStatus('delivered'), 'Selesai')
  assert.equal(formatAuditStatus('delivered', 'shipping'), 'Terkirim')
  assert.equal(formatAuditStatus('picked_up', 'shipping'), 'Dijemput kurir')
  assert.equal(formatAuditStatus('paid', 'payment'), 'Dibayar')
  assert.equal(formatAuditStatus('new_status'), 'New_status')
  assert.equal(formatAuditStatus(''), '')
})

test('audit summaries describe status, shipment, stock, and safe failures', () => {
  assert.equal(formatAuditSummary({
    action: 'status_changed',
    details: { from: 'packed', to: 'shipped' },
  }), 'Dikemas → Dikirim')
  assert.equal(formatAuditSummary({
    action: 'shipment_created',
    details: { carrier: 'JNE', trackingNumber: 'WYB-123' },
  }), 'JNE · resi WYB-123')
  assert.equal(formatAuditSummary({
    action: 'stock_adjusted',
    details: { from: { M: 4 }, to: { M: 3 } },
  }), 'Ukuran M: 4 → 3')
  assert.equal(formatAuditSummary({
    action: 'shipment_creation_failed',
    details: { error: 'provider returned internal response with secret data' },
  }), 'Penyedia pengiriman mengalami kendala')
  assert.equal(formatAuditSummary({ action: 'shipment_created', details: {} }), '')
  assert.equal(formatAuditSummary({
    action: 'order_cancelled_paid',
    details: { reason: 'Customer requested cancellation' },
  }), 'Customer requested cancellation')
  assert.equal(formatAuditSummary({ action: 'unknown', details: null }), '')
})

test('audit actors and timestamps are formatted without throwing on invalid input', () => {
  assert.equal(formatAuditActor({ actorEmail: 'system' }), 'Sistem')
  assert.equal(formatAuditActor({ actorEmail: 'admin@example.test' }), 'Admin · admin@example.test')
  assert.equal(formatAuditActor({ actorEmail: '' }), 'Tidak diketahui')
  assert.equal(formatAuditTime('2026-12-02T07:45:00.000Z'), '02 Des 2026, 14.45 WIB')
  assert.equal(formatAuditTime('2026-12-02 07:45:00'), '02 Des 2026, 14.45 WIB')
  assert.equal(formatAuditTime('not-a-date'), '-')
  assert.equal(formatAuditTime(null), '-')
  assert.equal(getAuditDateKey('2026-12-02T17:30:00.000Z'), '2026-12-03')
})

test('audit logs are grouped by order with chronological timelines and a general group', () => {
  const groups = groupAuditLogsByOrder([
    {
      id: 4,
      actorEmail: 'system',
      action: 'shipment_created',
      entityType: 'order',
      entityId: '4',
      details: { orderNumber: 'AUR-4', customerName: 'Nadia' },
      createdAt: '2026-12-02T07:00:00.000Z',
    },
    {
      id: 3,
      action: 'status_changed',
      entityType: 'order',
      entityId: '4',
      details: { orderNumber: 'AUR-4', customerName: 'Nadia' },
      createdAt: '2026-12-02T06:00:00.000Z',
    },
    {
      id: 2,
      action: 'deleted',
      entityType: 'product',
      entityId: '2',
      details: {},
      createdAt: '2026-12-02T05:00:00.000Z',
    },
    {
      id: 1,
      action: 'expired',
      entityType: 'order',
      entityId: '9',
      details: {},
      createdAt: '2026-12-02T04:00:00.000Z',
    },
  ])

  assert.equal(groups[0].orderNumber, 'AUR-4')
  assert.equal(groups[0].customerName, 'Nadia')
  assert.deepEqual(groups[0].logs.map((log) => log.id), [3, 4])
  assert.equal(groups[1].key, 'general')
  assert.equal(groups[2].orderId, '9')
})
