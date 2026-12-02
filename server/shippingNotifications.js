export function createDeliveredEmailSender({ database, sendEmail, recordAudit }) {
  const inProgress = new Set()
  return async (orderId) => {
    if (inProgress.has(orderId)) return false
    inProgress.add(orderId)
    try {
      const order = database.prepare(`
        SELECT order_number AS orderNumber, customer_email AS customerEmail,
          delivered_email_sent_at AS deliveredEmailSentAt
        FROM orders
        WHERE id = ? AND shipping_status = 'delivered'
      `).get(orderId)
      if (!order || order.deliveredEmailSentAt) return false
      if (typeof order.customerEmail !== 'string' || !order.customerEmail.trim()) {
        recordAudit('system', 'delivery_email_failed', 'order', orderId, { reason: 'recipient_missing' })
        return false
      }

      const sent = await sendEmail({
        to: order.customerEmail,
        subject: `Pesanan AUREVÉ ${order.orderNumber} sudah sampai`,
        text: `Pesanan ${order.orderNumber} sudah sampai.`,
      })
      if (!sent) {
        recordAudit('system', 'delivery_email_failed', 'order', orderId, { reason: 'delivery_failed' })
        return false
      }
      const updated = database.prepare(`
        UPDATE orders SET delivered_email_sent_at = CURRENT_TIMESTAMP
        WHERE id = ? AND delivered_email_sent_at IS NULL AND shipping_status = 'delivered'
      `).run(orderId)
      if (updated.changes) {
        recordAudit('system', 'delivery_email_sent', 'order', orderId, { type: 'delivered' })
      }
      return updated.changes === 1
    } finally {
      inProgress.delete(orderId)
    }
  }
}
