import { randomBytes, createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import bcrypt from 'bcryptjs'
import cookieParser from 'cookie-parser'
import Database from 'better-sqlite3'
import express from 'express'
import rateLimit from 'express-rate-limit'
import multer from 'multer'
import nodemailer from 'nodemailer'
import {
  mapMidtransTransactionStatus,
  parseMidtransGrossAmount,
  verifyMidtransSignature,
} from './midtrans.js'
import { assertProductionConfig } from './productionConfig.js'
import { getProductReadiness } from './productReadiness.js'
import {
  cancelBiteshipOrder,
  createShipment,
  getFallbackShippingRates,
  getMissingShippingConfigVariables,
  getCourierCode,
  getShippingRates,
  getShipmentStatusLabel,
  refreshShipmentTracking,
  refreshPendingShipmentStatuses,
} from './shipping.js'
import { createDeliveredEmailSender } from './shippingNotifications.js'

const envFilePath = fileURLToPath(new URL('../.env', import.meta.url))
if (process.env.NODE_ENV !== 'test' && typeof process.loadEnvFile === 'function' && existsSync(envFilePath)) {
  process.loadEnvFile(envFilePath)
}

const serverDirectory = dirname(fileURLToPath(import.meta.url))
const databasePath = resolve(process.env.DATABASE_PATH || `${serverDirectory}/../data/aureve.sqlite`)
const uploadDirectory = resolve(dirname(databasePath), 'uploads')
const production = process.env.NODE_ENV === 'production'
const developmentAdminEmail = production ? '' : 'admin@aureve.local'
const adminEmail = (process.env.ADMIN_EMAIL || developmentAdminEmail).trim().toLowerCase()
const adminPassword = process.env.ADMIN_PASSWORD || (production ? '' : 'AureveDemo2026!')
const smtpHost = process.env.SMTP_HOST?.trim()
const smtpPort = Number(process.env.SMTP_PORT || 587)
const smtpUser = process.env.SMTP_USER?.trim()
const smtpPassword = process.env.SMTP_PASSWORD
const mailFrom = process.env.MAIL_FROM?.trim()
const appBaseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '')
const publicSiteUrl = process.env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')
const midtransServerKey = process.env.MIDTRANS_SERVER_KEY?.trim() || ''
const midtransSignatureSecretKey = process.env.MIDTRANS_SIGNATURE_SECRET_KEY?.trim() || ''
const midtransIsProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true'
const shippingProvider = process.env.SHIPPING_PROVIDER?.trim().toLowerCase() || 'none'
const configuredTrackingInterval = Number(process.env.SHIPPING_TRACKING_INTERVAL_MINUTES || 30)
const shippingTrackingIntervalMinutes = Number.isFinite(configuredTrackingInterval)
  ? Math.max(5, Math.floor(configuredTrackingInterval))
  : 30
const configuredTrackingCache = Number(process.env.SHIPPING_TRACKING_CACHE_MINUTES || 10)
const shippingTrackingCacheMinutes = Number.isFinite(configuredTrackingCache)
  ? Math.max(1, Math.floor(configuredTrackingCache))
  : 10
const shippingConfig = {
  apiKey: process.env.SHIPPING_API_KEY?.trim() || '',
  baseUrl: process.env.SHIPPING_BASE_URL?.trim() || '',
  originContactName: process.env.SHIPPING_ORIGIN_CONTACT_NAME?.trim() || '',
  originContactPhone: process.env.SHIPPING_ORIGIN_CONTACT_PHONE?.trim() || '',
  originContactEmail: process.env.SHIPPING_ORIGIN_CONTACT_EMAIL?.trim() || '',
  originAddress: process.env.SHIPPING_ORIGIN_ADDRESS?.trim() || '',
  originCity: process.env.SHIPPING_ORIGIN_CITY?.trim() || '',
  originDistrict: process.env.SHIPPING_ORIGIN_DISTRICT?.trim() || '',
  originPostalCode: process.env.SHIPPING_ORIGIN_POSTAL_CODE?.trim() || '',
  couriers: process.env.SHIPPING_COURIERS?.trim() || 'jne,jnt,sicepat,anteraja,pos,tiki',
  allowMissingApiKey: process.env.NODE_ENV === 'test',
  allowInsecureHttp: process.env.NODE_ENV === 'test',
}
if (shippingProvider === 'biteship') {
  const missingShippingConfig = getMissingShippingConfigVariables(shippingConfig, {
    includeShipmentContact: true,
    allowMissingApiKey: false,
  })
  if (missingShippingConfig.length) {
    console.warn(`Biteship configuration is incomplete. Missing environment variables: ${missingShippingConfig.join(', ')}`)
  }
}
const orderReservationMinutes = Number(process.env.ORDER_RESERVATION_MINUTES || 45)
const dummyPasswordHash = bcrypt.hashSync('aureve-invalid-password', 12)
if (!['biteship', 'komerce', 'none'].includes(shippingProvider)) {
  throw new Error('SHIPPING_PROVIDER must be biteship, komerce, or none.')
}
assertProductionConfig(process.env)
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || (production ? 1 : 0))
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5) {
  throw new Error('TRUST_PROXY_HOPS must be a whole number between 0 and 5.')
}
if (!Number.isInteger(orderReservationMinutes) || orderReservationMinutes < 1 || orderReservationMinutes > 1440) {
  throw new Error('ORDER_RESERVATION_MINUTES must be a whole number between 1 and 1440.')
}
mkdirSync(uploadDirectory, { recursive: true })
const defaultContactDetails = {
  email: 'clientcare@aureve.example',
  whatsapp: '+62 000 0000 0000',
  instagram: 'https://www.instagram.com/aureve.example/',
  phone: '+62 000 0000 0000',
}

const database = new Database(databasePath)
database.pragma('journal_mode = WAL')
database.pragma('foreign_keys = ON')
database.pragma('busy_timeout = 5000')
database.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer',
    email_verified_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS email_verification_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_email TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT NOT NULL UNIQUE,
    user_id INTEGER REFERENCES users(id),
    subtotal INTEGER NOT NULL,
    shipping INTEGER NOT NULL,
    total INTEGER NOT NULL,
    shipping_method TEXT NOT NULL,
    shipping_address TEXT NOT NULL,
    shipping_carrier TEXT,
    shipping_service TEXT,
    shipping_rate_id TEXT,
    courier_code TEXT,
    shipping_estimate TEXT,
    shipping_booking_started_at INTEGER,
    tracking_number TEXT,
    tracking_url TEXT,
    tracking_id TEXT,
    shipping_status TEXT,
    shipping_status_updated_at TEXT,
    shipping_last_checked_at TEXT,
    delivered_email_sent_at TEXT,
    shipping_error TEXT,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL,
    refund_status TEXT,
    midtrans_order_id TEXT,
    midtrans_gross_amount INTEGER,
    midtrans_redirect_url TEXT,
    order_status_token_hash TEXT,
    fulfillment_status TEXT NOT NULL DEFAULT 'processing',
    reservation_expires_at INTEGER,
    checkout_ip TEXT,
    currency_code TEXT NOT NULL DEFAULT 'IDR',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS checkout_idempotency (
    key_hash TEXT PRIMARY KEY,
    request_fingerprint TEXT NOT NULL,
    order_id INTEGER NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    size TEXT NOT NULL,
    quantity INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    price INTEGER NOT NULL,
    currency_code TEXT NOT NULL DEFAULT 'IDR',
    category TEXT NOT NULL,
    color TEXT NOT NULL,
    material TEXT NOT NULL,
    audience TEXT NOT NULL DEFAULT 'unisex',
    sizes TEXT NOT NULL,
    gallery TEXT NOT NULL,
    weight_grams INTEGER NOT NULL DEFAULT 0,
    length_cm INTEGER NOT NULL DEFAULT 0,
    width_cm INTEGER NOT NULL DEFAULT 0,
    height_cm INTEGER NOT NULL DEFAULT 0,
    description TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    is_featured INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS favorites (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, product_id)
  );
  CREATE TABLE IF NOT EXISTS product_inventory (
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    size TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (product_id, size)
  );
  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    image TEXT NOT NULL,
    alt TEXT NOT NULL,
    excerpt TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS site_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS cms_deleted_entities (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    deleted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (entity_type, entity_id)
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);
  CREATE INDEX IF NOT EXISTS order_items_product_idx ON order_items(product_id);
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS email_verification_user_idx ON email_verification_tokens(user_id);
  CREATE INDEX IF NOT EXISTS email_verification_expiry_idx ON email_verification_tokens(expires_at);
  CREATE INDEX IF NOT EXISTS password_reset_user_idx ON password_reset_tokens(user_id);
  CREATE INDEX IF NOT EXISTS password_reset_expiry_idx ON password_reset_tokens(expires_at);
`)
database.prepare('INSERT OR IGNORE INTO site_settings (setting_key, setting_value) VALUES (?, ?)')
  .run('contact', JSON.stringify(defaultContactDetails))

const userColumns = database.pragma('table_info(users)')
if (!userColumns.some((column) => column.name === 'role')) {
  database.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'customer'")
}
if (!userColumns.some((column) => column.name === 'email_verified_at')) {
  database.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT')
  database.prepare('UPDATE users SET email_verified_at = CURRENT_TIMESTAMP').run()
}

const productColumns = database.pragma('table_info(products)')
if (!productColumns.some((column) => column.name === 'currency_code')) {
  database.transaction(() => {
    database.exec("ALTER TABLE products ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'USD'")
    database.exec("UPDATE products SET price = price * 16000, currency_code = 'IDR'")
  })()
}
for (const [column, definition] of [
  ['weight_grams', 'INTEGER NOT NULL DEFAULT 0'],
  ['length_cm', 'INTEGER NOT NULL DEFAULT 0'],
  ['width_cm', 'INTEGER NOT NULL DEFAULT 0'],
  ['height_cm', 'INTEGER NOT NULL DEFAULT 0'],
]) {
  if (!productColumns.some((existing) => existing.name === column)) {
    database.exec(`ALTER TABLE products ADD COLUMN ${column} ${definition}`)
  }
}
if (!productColumns.some((column) => column.name === 'is_featured')) {
  database.exec('ALTER TABLE products ADD COLUMN is_featured INTEGER NOT NULL DEFAULT 0')
}

const orderColumns = database.pragma('table_info(orders)')
if (!orderColumns.some((column) => column.name === 'currency_code')) {
  database.exec("ALTER TABLE orders ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'USD'")
}
if (!orderColumns.some((column) => column.name === 'shipping_carrier')) {
  database.exec('ALTER TABLE orders ADD COLUMN shipping_carrier TEXT')
}
if (!orderColumns.some((column) => column.name === 'tracking_number')) {
  database.exec('ALTER TABLE orders ADD COLUMN tracking_number TEXT')
}
if (!orderColumns.some((column) => column.name === 'tracking_url')) {
  database.exec('ALTER TABLE orders ADD COLUMN tracking_url TEXT')
}
if (!orderColumns.some((column) => column.name === 'reservation_expires_at')) {
  database.exec('ALTER TABLE orders ADD COLUMN reservation_expires_at INTEGER')
  database.prepare(`
    UPDATE orders
    SET reservation_expires_at = CAST(strftime('%s', created_at) AS INTEGER) * 1000 + ?
    WHERE reservation_expires_at IS NULL
      AND payment_status = 'sandbox_pending'
      AND fulfillment_status = 'processing'
  `).run(orderReservationMinutes * 60 * 1000)
}
if (!orderColumns.some((column) => column.name === 'checkout_ip')) {
  database.exec('ALTER TABLE orders ADD COLUMN checkout_ip TEXT')
}
if (!orderColumns.some((column) => column.name === 'customer_email')) {
  database.exec('ALTER TABLE orders ADD COLUMN customer_email TEXT')
  database.exec(`
    CREATE INDEX IF NOT EXISTS orders_customer_email_idx
      ON orders(customer_email, payment_status, fulfillment_status)
  `)
}
if (!orderColumns.some((column) => column.name === 'midtrans_order_id')) {
  database.exec('ALTER TABLE orders ADD COLUMN midtrans_order_id TEXT')
}
if (!orderColumns.some((column) => column.name === 'midtrans_gross_amount')) {
  database.exec('ALTER TABLE orders ADD COLUMN midtrans_gross_amount INTEGER')
}
if (!orderColumns.some((column) => column.name === 'midtrans_redirect_url')) {
  database.exec('ALTER TABLE orders ADD COLUMN midtrans_redirect_url TEXT')
}
for (const [column, definition] of [
  ['shipping_service', 'TEXT'],
  ['shipping_rate_id', 'TEXT'],
  ['courier_code', 'TEXT'],
  ['shipping_estimate', 'TEXT'],
  ['shipping_booking_started_at', 'INTEGER'],
  ['order_status_token_hash', 'TEXT'],
]) {
  if (!orderColumns.some((existing) => existing.name === column)) {
    database.exec(`ALTER TABLE orders ADD COLUMN ${column} ${definition}`)
  }
}
if (!database.pragma('table_info(orders)').some((column) => column.name === 'refund_status')) {
  database.exec('ALTER TABLE orders ADD COLUMN refund_status TEXT')
}
const orderUserColumn = database.pragma('table_info(orders)').find((column) => column.name === 'user_id')
if (orderUserColumn?.notnull) {
  database.pragma('foreign_keys = OFF')
  try {
    database.transaction(() => {
      database.exec(`
        CREATE TABLE orders_guest_checkout (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_number TEXT NOT NULL UNIQUE,
          user_id INTEGER REFERENCES users(id),
          subtotal INTEGER NOT NULL,
          shipping INTEGER NOT NULL,
          total INTEGER NOT NULL,
          shipping_method TEXT NOT NULL,
          shipping_address TEXT NOT NULL,
          shipping_carrier TEXT,
          shipping_service TEXT,
          shipping_rate_id TEXT,
          shipping_booking_started_at INTEGER,
          tracking_number TEXT,
          tracking_url TEXT,
          tracking_id TEXT,
          shipping_status TEXT,
          shipping_status_updated_at TEXT,
          shipping_last_checked_at TEXT,
          delivered_email_sent_at TEXT,
          shipping_error TEXT,
          payment_method TEXT NOT NULL,
          payment_status TEXT NOT NULL,
          refund_status TEXT,
          midtrans_order_id TEXT,
          midtrans_gross_amount INTEGER,
          midtrans_redirect_url TEXT,
          order_status_token_hash TEXT,
          fulfillment_status TEXT NOT NULL DEFAULT 'processing',
          reservation_expires_at INTEGER,
          checkout_ip TEXT,
          currency_code TEXT NOT NULL DEFAULT 'IDR',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO orders_guest_checkout (
          id, order_number, user_id, subtotal, shipping, total, shipping_method,
          shipping_address, shipping_carrier, shipping_service, shipping_rate_id, shipping_booking_started_at, tracking_number, tracking_url,
          payment_method, payment_status, refund_status, midtrans_order_id, midtrans_gross_amount, midtrans_redirect_url,
          order_status_token_hash, fulfillment_status, reservation_expires_at, checkout_ip, currency_code, created_at
        )
        SELECT id, order_number, user_id, subtotal, shipping, total, shipping_method,
          shipping_address, shipping_carrier, shipping_service, shipping_rate_id, shipping_booking_started_at, tracking_number, tracking_url,
          payment_method, payment_status, refund_status, midtrans_order_id, midtrans_gross_amount, midtrans_redirect_url,
          order_status_token_hash, fulfillment_status, reservation_expires_at, checkout_ip, currency_code, created_at
        FROM orders;
        DROP TABLE orders;
        ALTER TABLE orders_guest_checkout RENAME TO orders;
        CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS orders_reservation_expiry_idx ON orders(payment_status, fulfillment_status, reservation_expires_at);
      `)
    })()
  } finally {
    database.pragma('foreign_keys = ON')
  }
}
for (const [column, definition] of [
  ['shipment_email_sent_at', 'TEXT'],
  ['tracking_id', 'TEXT'],
  ['shipping_status', 'TEXT'],
  ['shipping_status_updated_at', 'TEXT'],
  ['shipping_last_checked_at', 'TEXT'],
  ['delivered_email_sent_at', 'TEXT'],
  ['shipping_error', 'TEXT'],
]) {
  if (!database.pragma('table_info(orders)').some((existing) => existing.name === column)) {
    database.exec(`ALTER TABLE orders ADD COLUMN ${column} ${definition}`)
  }
}
database.exec(`
  CREATE TABLE IF NOT EXISTS shipment_tracking_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    occurred_at TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    event_key TEXT NOT NULL UNIQUE
  );
  CREATE INDEX IF NOT EXISTS shipment_tracking_events_order_time_idx
    ON shipment_tracking_events(order_id, occurred_at DESC, id DESC);
`)
const ordersMissingCourier = database.prepare(`
  SELECT id, shipping_carrier AS shippingCarrier, shipping_rate_id AS shippingRateId
  FROM orders WHERE courier_code IS NULL OR courier_code = ''
`).all()
const updateCourierCode = database.prepare('UPDATE orders SET courier_code = ? WHERE id = ?')
for (const order of ordersMissingCourier) {
  const courierCode = getCourierCode(order.shippingRateId) || getCourierCode(order.shippingCarrier)
  if (courierCode) updateCourierCode.run(courierCode, order.id)
}
database.exec(`
  CREATE INDEX IF NOT EXISTS orders_reservation_expiry_idx
    ON orders(payment_status, fulfillment_status, reservation_expires_at);
  CREATE INDEX IF NOT EXISTS orders_checkout_ip_idx
    ON orders(checkout_ip, payment_status, fulfillment_status);
  CREATE UNIQUE INDEX IF NOT EXISTS orders_midtrans_order_id_idx
    ON orders(midtrans_order_id) WHERE midtrans_order_id IS NOT NULL;
`)

const seedProducts = [
  { id: 1, name: 'Sculpted Wool Blazer', price: 6720000, category: 'Outerwear', color: 'Ivory', material: 'Wool blend', audience: 'women', sizes: ['XS', 'S', 'M', 'L'], gallery: ['https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1496747611176-843222e1e57c?auto=format&fit=crop&w=900&q=80'] },
  { id: 2, name: 'Relaxed Leather Trench', price: 8960000, category: 'Outerwear', color: 'Stone', material: 'Italian leather', audience: 'men', sizes: ['S', 'M', 'L', 'XL'], gallery: ['https://images.unsplash.com/photo-1617137968427-85924c800a22?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=900&q=80'] },
  { id: 3, name: 'Tailored Pleat Trousers', price: 3840000, category: 'Tailoring', color: 'Black', material: 'Stretch twill', audience: 'men', sizes: ['XS', 'S', 'M', 'L', 'XL'], gallery: ['https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1617137968427-85924c800a22?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=900&q=80'] },
  { id: 4, name: 'Monochrome Knit Polo', price: 2880000, category: 'Knitwear', color: 'Ash', material: 'Cotton knit', audience: 'men', sizes: ['S', 'M', 'L'], gallery: ['https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1617137968427-85924c800a22?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=900&q=80'] },
  { id: 5, name: 'Woven Cotton Shirt', price: 3360000, category: 'Shirts', color: 'Bone', material: 'Cotton poplin', audience: 'men', sizes: ['XS', 'S', 'M', 'L', 'XL'], gallery: ['https://images.unsplash.com/photo-1617137968427-85924c800a22?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=900&q=80'] },
  { id: 6, name: 'Double Face Wool Coat', price: 10240000, category: 'Outerwear', color: 'Black', material: 'Double-faced wool', audience: 'men', sizes: ['S', 'M', 'L'], gallery: ['https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1617137968427-85924c800a22?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=900&q=80'] },
  { id: 7, name: 'Soft Tailored Dress', price: 5120000, category: 'Dresses', color: 'Ecru', material: 'Silk blend', audience: 'women', sizes: ['XS', 'S', 'M', 'L'], gallery: ['https://images.unsplash.com/photo-1496747611176-843222e1e57c?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=80'] },
  { id: 8, name: 'Structured Leather Tote', price: 4160000, category: 'Accessories', color: 'Black', material: 'Full grain leather', audience: 'unisex', sizes: ['One Size'], gallery: ['https://images.unsplash.com/photo-1524504388940-b1c1722653e1?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=900&q=80'] },
  { id: 9, name: 'Minimal Day Backpack', price: 5440000, category: 'Accessories', color: 'Navy', material: 'Technical canvas', audience: 'unisex', sizes: ['One Size'], gallery: ['https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=900&q=80'] },
  { id: 10, name: 'Woven Cashmere Scarf', price: 2480000, category: 'Accessories', color: 'Charcoal', material: 'Cashmere blend', audience: 'unisex', sizes: ['One Size'], gallery: ['https://images.unsplash.com/photo-1601924994987-69e26d50dc26?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1606760227091-3dd870d97f1d?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1544923246-77307dd654cb?auto=format&fit=crop&w=900&q=80'] },
  { id: 11, name: 'Sculptural Silver Cuff', price: 3040000, category: 'Accessories', color: 'Silver', material: 'Sterling silver', audience: 'unisex', sizes: ['One Size'], gallery: ['https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1617038220319-276d3cfab638?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?auto=format&fit=crop&w=900&q=80'] },
  { id: 12, name: 'Minimal Acetate Sunglasses', price: 2240000, category: 'Accessories', color: 'Black', material: 'Acetate', audience: 'unisex', sizes: ['One Size'], gallery: ['https://images.unsplash.com/photo-1511499767150-a48a237f0083?auto=format&fit=crop&w=900&q=80'] },
]

const insertSeedProduct = database.prepare(`
  INSERT OR IGNORE INTO products (id, name, price, currency_code, category, color, material, audience, sizes, gallery)
  VALUES (@id, @name, @price, 'IDR', @category, @color, @material, @audience, @sizes, @gallery)
`)
for (const product of seedProducts) {
  if (database.prepare('SELECT 1 FROM cms_deleted_entities WHERE entity_type = ? AND entity_id = ?')
    .get('product', String(product.id))) continue
  insertSeedProduct.run({ ...product, sizes: JSON.stringify(product.sizes), gallery: JSON.stringify(product.gallery) })
}
for (const product of database.prepare('SELECT id, sizes FROM products').all()) {
  syncProductInventory(product.id, JSON.parse(product.sizes))
}
database.prepare(`
  UPDATE products SET name = @name, color = @color, material = @material, audience = @audience,
    gallery = @gallery, updated_at = CURRENT_TIMESTAMP
  WHERE id = 12 AND name = 'Minimal Leather Belt' AND gallery LIKE '%photo-1624222247344%'
`).run({
  name: 'Minimal Acetate Sunglasses',
  color: 'Black',
  material: 'Acetate',
  audience: 'unisex',
  gallery: JSON.stringify(['https://images.unsplash.com/photo-1511499767150-a48a237f0083?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1508296695146-257a814070b4?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1572635196237-14b3f281503f?auto=format&fit=crop&w=900&q=80']),
})
database.prepare(`
  UPDATE products SET name = 'Minimal Day Backpack', color = 'Navy', material = 'Technical canvas',
    gallery = @gallery, updated_at = CURRENT_TIMESTAMP
  WHERE id = 9 AND name = 'Soft Leather Crossbody' AND gallery LIKE '%photo-1548036328%'
`).run({ gallery: JSON.stringify(['https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=900&q=80']) })
database.prepare(`
  UPDATE products SET gallery = @gallery, updated_at = CURRENT_TIMESTAMP
  WHERE id = 12 AND name = 'Minimal Acetate Sunglasses' AND gallery LIKE '%photo-1508296695146%'
`).run({ gallery: JSON.stringify(['https://images.unsplash.com/photo-1511499767150-a48a237f0083?auto=format&fit=crop&w=900&q=80']) })

const seedArticles = [
  { category: 'Materials', title: 'The quiet character of wool', image: 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?auto=format&fit=crop&w=900&q=80', alt: 'Textured wool garments', excerpt: 'A closer look at the natural texture and lasting character of wool.', body: 'The best materials reveal themselves slowly. Wool holds warmth without weight, texture without noise, and a shape that softens with time. We select fibres for how they feel in the hand and how they become part of a daily wardrobe.' },
  { category: 'Perspective', title: 'Dressing for the in-between', image: 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=80', alt: 'Contemporary fashion styling', excerpt: 'Thoughtful layers for the days that never fit one forecast.', body: 'An open collar, a light knit, a coat with room to move. Dressing for changing weather is an exercise in balance: pieces that can be added or left behind without losing their point of view.' },
  { category: 'Atelier', title: 'A closer look at the details', image: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?auto=format&fit=crop&w=900&q=80', alt: 'Thoughtfully styled clothing', excerpt: 'Small decisions in cut, finish and construction shape a garment.', body: 'A considered garment is built through many quiet decisions. We look closely at the line of a shoulder, the weight of a button and the way a seam sits against the body. These details are meant to be lived with, not simply noticed.' },
  { category: 'The edit', title: 'Pieces to return to', image: 'https://images.unsplash.com/photo-1496747611176-843222e1e57c?auto=format&fit=crop&w=900&q=80', alt: 'A timeless fashion look', excerpt: 'A small wardrobe of pieces that earns its place over time.', body: 'The pieces we return to most are often the simplest: a clean shirt, a reliable coat, trousers with the right ease. Choosing fewer, better things lets personal style become clearer with every wear.' },
]
const insertSeedArticle = database.prepare(`
  INSERT INTO articles (category, title, image, alt, excerpt, body, status)
  VALUES (@category, @title, @image, @alt, @excerpt, @body, 'published')
`)
if (!database.prepare('SELECT 1 FROM articles LIMIT 1').get()) {
  for (let index = 0; index < seedArticles.length; index += 1) {
    if (database.prepare('SELECT 1 FROM cms_deleted_entities WHERE entity_type = ? AND entity_id = ?')
      .get('article_seed', String(index))) continue
    insertSeedArticle.run(seedArticles[index])
  }
}

if (production) database.prepare("UPDATE users SET role = 'customer' WHERE role = 'admin'").run()
if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) && adminPassword.length >= 12) {
  const adminHash = bcrypt.hashSync(adminPassword, 12)
  database.prepare(`
    INSERT INTO users (name, email, password_hash, role) VALUES ('AUREVÉ Admin', ?, ?, 'admin')
    ON CONFLICT(email) DO UPDATE SET name = 'AUREVÉ Admin', password_hash = excluded.password_hash, role = 'admin'
  `).run(adminEmail, adminHash)
} else if (production) {
  console.warn('CMS admin is not seeded. Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters).')
}

const app = express()
const sessionDuration = 7 * 24 * 60 * 60 * 1000
const adminSessionDuration = 8 * 60 * 60 * 1000
const verificationDuration = 24 * 60 * 60 * 1000
const passwordResetDuration = 60 * 60 * 1000
const sessionCookie = 'aureve_session'
const adminSessionCookie = 'aureve_admin_session'
const orderStatusCookie = 'aureve_order_status'
const mailTransport = smtpHost
  ? nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: process.env.SMTP_SECURE === 'true' || smtpPort === 465,
    ...(smtpUser && smtpPassword ? { auth: { user: smtpUser, pass: smtpPassword } } : {}),
  })
  : null
app.set('trust proxy', trustProxyHops)
app.disable('x-powered-by')
app.use(express.json({ limit: '100kb' }))
app.use((request, response, next) => {
  if (request.body !== undefined
  && (!request.body || typeof request.body !== 'object' || Array.isArray(request.body))) {
  const error = new Error('Request body must be a JSON object.')
  error.status = 400
  return next(error)
  }
  const pending = [request.body]
  while (pending.length) {
  const value = pending.pop()
  if (typeof value === 'string' && value.length > 20000) {
    const error = new Error('A text field exceeds the maximum length of 20000 characters.')
    error.status = 400
    return next(error)
  }
  if (value && typeof value === 'object') pending.push(...Object.values(value))
  }
  next()
})
app.use(cookieParser())
const allowedRequestOrigins = new Set([
  appBaseUrl,
  ...(!production ? ['http://localhost:5173', 'http://127.0.0.1:5173'] : []),
  ...(process.env.ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim().replace(/\/+$/, '')).filter(Boolean),
].filter(Boolean))
app.use((request, response, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return next()
  const origin = request.get('Origin')
  const referer = request.get('Referer')
  const source = origin || (referer ? (() => {
    try { return new URL(referer).origin } catch { return '' }
  })() : '')
  if (source && !allowedRequestOrigins.has(source)) {
    return response.status(403).json({ error: 'This request origin is not allowed.' })
  }
  next()
})
app.use('/api/uploads', express.static(uploadDirectory, { maxAge: '1y', immutable: true }))

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many admin sign-in attempts. Try again later.' },
})
const adminLoginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (request) => typeof request.body?.email === 'string'
    ? request.body.email.trim().toLowerCase()
    : '',
  message: { error: 'Too many admin sign-in attempts for this email. Try again later.' },
})
const customerAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Try again later.' },
})
const customerLoginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (request) => typeof request.body?.email === 'string'
    ? request.body.email.trim().toLowerCase()
    : '',
  message: { error: 'Too many sign-in attempts for this email. Try again later.' },
})
const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many account creation attempts. Try again later.' },
})
const emailActionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many email requests. Try again later.' },
})
const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many checkout attempts. Please wait and try again.' },
})
const shippingRatesLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many shipping rate requests. Please wait and try again.' },
})
const orderStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many order status requests. Please wait and try again.' },
})

const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 5 },
  fileFilter: (_request, file, callback) => {
    if (allowedImageTypes.has(file.mimetype)) return callback(null, true)
    const error = new Error('Choose a JPG, PNG, WEBP, or GIF image.')
    error.status = 400
    callback(error)
  },
})

const hashToken = (token) => createHash('sha256').update(token).digest('hex')
const cleanExpiredSessions = database.prepare('DELETE FROM sessions WHERE expires_at <= ?')
const getUserForSession = database.prepare(`
  SELECT users.id, users.name, users.email, users.role
  FROM sessions JOIN users ON users.id = sessions.user_id
  WHERE sessions.token_hash = ? AND sessions.expires_at > ?
`)

function issueSession(response, userId, cookieName = sessionCookie) {
  const token = randomBytes(32).toString('hex')
  const isAdmin = cookieName === adminSessionCookie
  const duration = isAdmin ? adminSessionDuration : sessionDuration
  const expiresAt = Date.now() + duration
  database.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(token), userId, expiresAt)
  response.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: production ? 'lax' : isAdmin ? 'strict' : 'lax',
    secure: production,
    maxAge: duration,
    path: '/',
  })
}

function issueOrderStatusCookie(response, token) {
  response.cookie(orderStatusCookie, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: production,
    path: '/api',
  })
}

function requireUser(request, response, next) {
  const token = request.cookies[sessionCookie]
  if (!token) return response.status(401).json({ error: 'Please sign in to continue.' })

  const user = getUserForSession.get(hashToken(token), Date.now())
  if (!user) return response.status(401).json({ error: 'Your session has expired. Please sign in again.' })
  if (user.role !== 'customer') return response.status(403).json({ error: 'This session cannot access customer features.' })
  request.user = user
  next()
}

function requireAdmin(request, response, next) {
  const token = request.cookies[adminSessionCookie]
  if (!token) return response.status(401).json({ error: 'Administrator sign-in is required.' })
  const user = getUserForSession.get(hashToken(token), Date.now())
  if (!user || user.role !== 'admin') return response.status(401).json({ error: 'Administrator sign-in is required.' })
  request.user = user
  next()
}

async function sendEmail({ to, subject, text }) {
  try {
    if (!mailTransport) {
      console.info(`[development email] ${subject}`)
      return true
    }
    await mailTransport.sendMail({ from: mailFrom, to, subject, text })
    return true
  } catch {
    console.error('Email delivery failed.')
    return false
  }
}

function createOneTimeToken(tableName, userId, expiresAt) {
  const token = randomBytes(32).toString('hex')
  database.prepare('DELETE FROM email_verification_tokens WHERE expires_at <= ?').run(Date.now())
  database.prepare('DELETE FROM password_reset_tokens WHERE expires_at <= ?').run(Date.now())
  database.prepare(`DELETE FROM ${tableName} WHERE user_id = ?`).run(userId)
  database.prepare(`INSERT INTO ${tableName} (token_hash, user_id, expires_at) VALUES (?, ?, ?)`)
    .run(hashToken(token), userId, expiresAt)
  return token
}

function recordSystemAudit(actorEmail, action, entityType, entityId = null, details = {}) {
  const auditDetails = addOrderAuditContext(entityType, entityId, details)
  database.prepare(`
    INSERT INTO admin_audit_logs (actor_email, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(actorEmail, action, entityType, entityId === null ? null : String(entityId), JSON.stringify(auditDetails))
}

function addOrderAuditContext(entityType, entityId, details) {
  const auditDetails = details && typeof details === 'object' && !Array.isArray(details) ? details : {}
  if (entityType !== 'order' || entityId == null) return auditDetails

  const order = database.prepare(`
    SELECT order_number AS orderNumber, shipping_address AS shippingAddress
    FROM orders WHERE id = ?
  `).get(entityId)
  if (!order) return auditDetails

  let customerName = ''
  try {
    const address = JSON.parse(order.shippingAddress)
    customerName = typeof address?.name === 'string' ? address.name.trim() : ''
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  return {
    ...auditDetails,
    orderNumber: order.orderNumber,
    ...(customerName ? { customerName } : {}),
  }
}

const recordAdminAudit = (request, action, entityType, entityId = null, details = {}) => {
  const auditDetails = addOrderAuditContext(entityType, entityId, details)
  database.prepare(`
    INSERT INTO admin_audit_logs (actor_email, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(request.user.email, action, entityType, entityId === null ? null : String(entityId), JSON.stringify(auditDetails))
}

const trackingRefreshesInFlight = new Map()
async function refreshOrderTracking(order) {
  const existingRefresh = trackingRefreshesInFlight.get(order.id)
  if (existingRefresh) return existingRefresh
  const refresh = refreshShipmentTracking(database, order, { config: shippingConfig })
  trackingRefreshesInFlight.set(order.id, refresh)
  try {
    const result = await refresh
    if (!result.success) {
      console.error('Biteship tracking request failed.', {
        orderId: order.id,
        endpoint: result.error.endpoint || 'tracking configuration',
        httpStatus: result.error.httpStatus ?? result.error.status ?? null,
      })
    }
    return result
  } finally {
    if (trackingRefreshesInFlight.get(order.id) === refresh) trackingRefreshesInFlight.delete(order.id)
  }
}

function getTrackingEvents(orderId) {
  return database.prepare(`
    SELECT occurred_at AS occurredAt, status, note
    FROM shipment_tracking_events
    WHERE order_id = ?
    ORDER BY occurred_at DESC, id DESC
  `).all(orderId).map((event) => ({
    occurredAt: event.occurredAt,
    label: getShipmentStatusLabel(event.status),
    note: event.note,
  }))
}

function getTrackingResponse(order, providerUnavailable = false) {
  const events = getTrackingEvents(order.id)
  const status = order.shippingStatus || 'unknown'
  return {
    currentStatus: status,
    label: getShipmentStatusLabel(status),
    updatedAt: order.shippingStatusUpdatedAt || events[0]?.occurredAt || null,
    events,
    estimatedDelivery: order.shippingEstimate || null,
    providerUnavailable,
  }
}

function getOrderForTracking(orderNumber) {
  return database.prepare(`
    SELECT id, order_number AS orderNumber, user_id AS userId,
      order_status_token_hash AS orderStatusTokenHash,
      payment_method AS paymentMethod, tracking_number AS waybill,
      courier_code AS courierCode, shipping_rate_id AS shippingRateId,
      shipping_carrier AS shippingCarrier, shipping_status AS shippingStatus,
      shipping_status_updated_at AS shippingStatusUpdatedAt,
      shipping_last_checked_at AS shippingLastCheckedAt,
      shipping_estimate AS shippingEstimate
    FROM orders WHERE order_number = ?
  `).get(orderNumber)
}

const shipmentEmailInProgress = new Set()
async function sendShipmentEmail(orderId) {
  if (shipmentEmailInProgress.has(orderId)) return false
  shipmentEmailInProgress.add(orderId)
  try {
    const order = database.prepare(`
      SELECT order_number AS orderNumber, customer_email AS customerEmail,
        shipping_address AS shippingAddress, shipping_carrier AS shippingCarrier,
        tracking_number AS trackingNumber, tracking_url AS trackingUrl,
        shipment_email_sent_at AS shipmentEmailSentAt
      FROM orders WHERE id = ?
    `).get(orderId)
    if (!order || order.shipmentEmailSentAt || !order.trackingNumber || !isSecureTrackingUrl(order.trackingUrl)) return false

    const address = JSON.parse(order.shippingAddress)
    const recipient = order.customerEmail || address.email
    if (typeof recipient !== 'string' || !recipient.trim()) {
      recordSystemAudit('system', 'shipment_email_failed', 'order', orderId, { reason: 'recipient_missing' })
      return false
    }
    const sent = await sendEmail({
      to: recipient,
      subject: `Pesanan AUREVÉ ${order.orderNumber} sudah dikirim`,
      text: [
        `Nomor order: ${order.orderNumber}`,
        `Kurir: ${order.shippingCarrier || 'Kurir'}`,
        `Nomor resi: ${order.trackingNumber}`,
        `Lacak pesanan: ${order.trackingUrl}`,
      ].join('\n'),
    })
    if (!sent) {
      recordSystemAudit('system', 'shipment_email_failed', 'order', orderId, { reason: 'delivery_failed' })
      return false
    }
    const updated = database.prepare(`
      UPDATE orders SET shipment_email_sent_at = CURRENT_TIMESTAMP
      WHERE id = ? AND shipment_email_sent_at IS NULL
    `).run(orderId)
    if (updated.changes) {
      recordSystemAudit('system', 'shipment_email_sent', 'order', orderId, { type: 'shipment' })
    }
    return updated.changes === 1
  } finally {
    shipmentEmailInProgress.delete(orderId)
  }
}

const sendDeliveredEmail = createDeliveredEmailSender({
  database,
  sendEmail,
  recordAudit: recordSystemAudit,
})

function restoreReservedOrderStock(orderId) {
  const items = database.prepare(
    'SELECT product_id AS productId, size, quantity FROM order_items WHERE order_id = ?'
  ).all(orderId)
  const restoreStock = database.prepare(`
    UPDATE product_inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP
    WHERE product_id = ? AND size = ?
  `)
  for (const item of items) {
    restoreStock.run(item.quantity, item.productId, item.size)
  }
  return items.length
}

function canCancelPaidOrder(order) {
  const shipmentHasMoved = ['picked_up', 'in_transit', 'delivered', 'returned'].includes(order.shippingStatus)
  const needsBiteshipCancellation = Boolean(order.trackingNumber) && shippingProvider === 'biteship'
  return order.paymentStatus === 'paid'
    && ['processing', 'packed'].includes(order.fulfillmentStatus)
    && !order.refundStatus
    && !shipmentHasMoved
    && (!needsBiteshipCancellation || Boolean(order.trackingId))
}

const paidCancellationsInProgress = new Set()

function expirePendingOrderReservations({ actorEmail = 'system' } = {}) {
  const now = Date.now()
  cleanExpiredSessions.run(now)
  database.prepare('DELETE FROM email_verification_tokens WHERE expires_at <= ?').run(now)
  database.prepare('DELETE FROM password_reset_tokens WHERE expires_at <= ?').run(now)
  const expiredOrders = database.prepare(`
    SELECT id
    FROM orders
    WHERE payment_status IN ('sandbox_pending', 'pending')
      AND fulfillment_status = 'processing'
      AND reservation_expires_at IS NOT NULL
      AND reservation_expires_at <= ?
    ORDER BY id
  `).all(now)

  if (expiredOrders.length === 0) {
    return 0
  }

  const expireReservation = database.prepare(`
    UPDATE orders
    SET fulfillment_status = 'cancelled', payment_status = 'expired'
    WHERE id = ?
      AND payment_status IN ('sandbox_pending', 'pending')
      AND fulfillment_status = 'processing'
      AND reservation_expires_at IS NOT NULL
      AND reservation_expires_at <= ?
  `)
  let cancelledCount = 0
  database.transaction(() => {
    for (const { id: orderId } of expiredOrders) {
      if (!expireReservation.run(orderId, now).changes) continue
      const restoredItems = restoreReservedOrderStock(orderId)
      cancelledCount += 1
      recordSystemAudit(actorEmail, 'expired', 'order', orderId, {
        reason: 'reservation_expired',
        restoredItems,
      })
    }
  })()

  return cancelledCount
}

function detectImageFormat(buffer) {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mimeType: 'image/jpeg', extension: 'jpg' }
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mimeType: 'image/png', extension: 'png' }
  if (buffer.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/)) return { mimeType: 'image/gif', extension: 'gif' }
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return { mimeType: 'image/webp', extension: 'webp' }
  return null
}

function isValidImageReference(image) {
  if (typeof image !== 'string' || image.length > 1000) return false
  if (/^\/api\/uploads\/[a-f0-9]{32}\.(?:jpg|png|webp|gif)$/.test(image)) return true
  try {
    return ['http:', 'https:'].includes(new URL(image).protocol)
  } catch {
    return false
  }
}

app.post('/api/admin/uploads', requireAdmin, imageUpload.array('images', 5), async (request, response, next) => {
  const files = request.files || []
  if (!files.length) return response.status(400).json({ error: 'Select at least one image to upload.' })

  const normalizedFiles = files.map((file) => ({ file, format: detectImageFormat(file.buffer) }))
  if (normalizedFiles.some(({ file, format }) => !format || format.mimeType !== file.mimetype)) {
    return response.status(400).json({ error: 'One or more files are not valid images.' })
  }

  const savedFiles = normalizedFiles.map(({ file, format }) => ({
    file,
    filename: `${randomBytes(16).toString('hex')}.${format.extension}`,
  }))
  try {
    await Promise.all(savedFiles.map(({ file, filename }) => writeFile(resolve(uploadDirectory, filename), file.buffer, { flag: 'wx' })))
  } catch (error) {
    await Promise.all(savedFiles.map(({ filename }) => unlink(resolve(uploadDirectory, filename)).catch(() => {})))
    return next(error)
  }

  recordAdminAudit(request, 'uploaded', 'images', null, { count: savedFiles.length, bytes: files.reduce((total, file) => total + file.size, 0) })
  response.status(201).json({ images: savedFiles.map(({ filename, file }) => ({ url: `/api/uploads/${filename}`, size: file.size })) })
})

function presentProduct(row, { publicView = false } = {}) {
  const numericStockBySize = Object.fromEntries(
    database.prepare('SELECT size, quantity FROM product_inventory WHERE product_id = ?').all(row.id)
      .map(({ size, quantity }) => [size, quantity]),
  )
  const product = {
    ...row,
    currencyCode: row.currency_code,
    unitsSold: publicView ? undefined : Number(row.units_sold ?? database.prepare(`
      SELECT COALESCE(SUM(order_items.quantity), 0) AS unitsSold
      FROM order_items JOIN orders ON orders.id = order_items.order_id
      WHERE order_items.product_id = ?
        AND orders.fulfillment_status != 'cancelled'
        AND orders.payment_status != 'expired'
    `).get(row.id).unitsSold),
    weightGrams: row.weight_grams,
    lengthCm: row.length_cm,
    widthCm: row.width_cm,
    heightCm: row.height_cm,
    sizes: JSON.parse(row.sizes),
    gallery: JSON.parse(row.gallery),
    stockBySize: numericStockBySize,
    isActive: Boolean(row.is_active),
    isFeatured: Boolean(row.is_featured),
    currency_code: undefined,
    units_sold: undefined,
    weight_grams: undefined,
    length_cm: undefined,
    width_cm: undefined,
    height_cm: undefined,
    is_active: undefined,
    is_featured: undefined,
    created_at: undefined,
    updated_at: undefined,
  }
  product.missingFields = getProductReadiness(product)
  if (publicView) {
    const publicProduct = { ...product }
    for (const field of ['unitsSold', 'weightGrams', 'lengthCm', 'widthCm', 'heightCm']) {
      delete publicProduct[field]
    }
    publicProduct.stockBySize = Object.fromEntries(Object.entries(numericStockBySize).map(([size, quantity]) => [
      size,
      quantity > 2 ? 'available' : quantity > 0 ? 'low' : 'out',
    ]))
    return publicProduct
  }
  return product
}

function syncProductInventory(productId, sizes) {
  const addVariant = database.prepare('INSERT OR IGNORE INTO product_inventory (product_id, size, quantity) VALUES (?, ?, 0)')
  for (const size of sizes) addVariant.run(productId, size)
}

function validateProduct(input) {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const category = typeof input.category === 'string' ? input.category.trim() : ''
  const color = typeof input.color === 'string' ? input.color.trim() : ''
  const material = typeof input.material === 'string' ? input.material.trim() : ''
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  const price = Number(input.price)
  const weightGrams = Number(input.weightGrams)
  const lengthCm = Number(input.lengthCm)
  const widthCm = Number(input.widthCm)
  const heightCm = Number(input.heightCm)
  const audience = input.audience
  const sizes = Array.isArray(input.sizes) ? input.sizes : []
  const gallery = Array.isArray(input.gallery) ? input.gallery : []
  const validImages = gallery.length > 0 && gallery.length <= 5 && gallery.every(isValidImageReference)

  if ((name.length > 0 && name.length < 2) || name.length > 120) return { error: 'Product name must be between 2 and 120 characters.' }
  if (!Number.isInteger(price) || price < 0 || price > 100000000) return { error: 'Enter a valid product price in IDR.' }
  if (category.length > 60 || !color || color.length > 60 || !material || material.length > 100) return { error: 'Complete the product category, color, and material.' }
  if (!['men', 'women', 'unisex'].includes(audience)) return { error: 'Choose a valid product audience.' }
  if (!sizes.length || sizes.length > 12 || sizes.some((size) => typeof size !== 'string' || !size.trim() || size.length > 24)) return { error: 'Add between 1 and 12 valid sizes.' }
  if (!validImages) return { error: 'Add between 1 and 5 valid image files or http(s) image URLs.' }
  if (description.length > 2000) return { error: 'Product description must be 2000 characters or less.' }
  for (const [, value, label, maximum] of [
    ['weightGrams', weightGrams, 'Package weight (grams)', 1000000],
    ['lengthCm', lengthCm, 'Package length (cm)', 500],
    ['widthCm', widthCm, 'Package width (cm)', 500],
    ['heightCm', heightCm, 'Package height (cm)', 500],
  ]) {
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
      return { error: `${label} must be a whole number between 0 and ${maximum}.` }
    }
  }
  return {
    value: {
      name, price, category, color, material, audience, sizes, gallery, description,
      weightGrams, lengthCm, widthCm, heightCm, isFeatured: Number(input.isFeatured === true),
    },
  }
}

function validateArticle(input) {
  const fields = ['category', 'title', 'image', 'alt', 'excerpt', 'body']
  const article = Object.fromEntries(fields.map((field) => [field, typeof input[field] === 'string' ? input[field].trim() : '']))
  if (article.category.length < 2 || article.category.length > 60) return { error: 'Enter an article category.' }
  if (article.title.length < 3 || article.title.length > 160) return { error: 'Article title must be between 3 and 160 characters.' }
  if (article.alt.length < 2 || article.alt.length > 200) return { error: 'Enter descriptive image alt text.' }
  if (article.excerpt.length < 10 || article.excerpt.length > 500) return { error: 'Article excerpt must be between 10 and 500 characters.' }
  if (article.body.length < 20 || article.body.length > 20000) return { error: 'Article body must be between 20 and 20000 characters.' }
  if (!isValidImageReference(article.image)) return { error: 'Upload a valid cover image or enter a valid http(s) image URL.' }
  if (!['draft', 'published'].includes(input.status)) return { error: 'Choose draft or published status.' }
  return { value: { ...article, status: input.status } }
}

function validateContactDetails(input) {
  const email = typeof input.email === 'string' ? input.email.trim() : ''
  const whatsapp = typeof input.whatsapp === 'string' ? input.whatsapp.trim() : ''
  const instagram = typeof input.instagram === 'string' ? input.instagram.trim() : ''
  const phone = typeof input.phone === 'string' ? input.phone.trim() : ''
  const validPhone = (value) => value.length <= 32 && /^\+\d[\d\s().-]{6,30}$/.test(value)

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: 'Enter a valid customer care email.' }
  if (!validPhone(whatsapp)) return { error: 'Enter a WhatsApp number with its country code.' }
  if (!validPhone(phone)) return { error: 'Enter a phone number with its country code.' }
  try {
    const instagramUrl = new URL(instagram)
    if (instagramUrl.protocol !== 'https:' || !['instagram.com', 'www.instagram.com'].includes(instagramUrl.hostname) || instagramUrl.pathname === '/') {
      return { error: 'Enter a valid Instagram profile URL.' }
    }

  } catch {
    return { error: 'Enter a valid Instagram profile URL.' }
  }
  return { value: { email, whatsapp, instagram, phone } }
}

function getShippingItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
    const error = new Error('Your bag is empty or contains too many items.')
    error.status = 400
    throw error
  }
  const requestedItems = items.map((item) => {
    const id = Number(item?.id)
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || !Number.isSafeInteger(id) || id < 1 || typeof item.quantity !== 'number'
      || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
      const error = new Error('One or more items in your bag are invalid.')
      error.status = 400
      throw error
    }
    return { id, quantity: item.quantity }
  })
  if (requestedItems.reduce((sum, item) => sum + item.quantity, 0) > 20) {
    const error = new Error('An order can reserve at most 20 units.')
    error.status = 400
    throw error
  }
  const productIds = [...new Set(requestedItems.map((item) => item.id))]
  const products = new Map(database.prepare(`
    SELECT products.id, products.name, products.price, products.category, products.description,
      products.weight_grams AS weightGrams, products.length_cm AS lengthCm,
      products.width_cm AS widthCm, products.height_cm AS heightCm,
      EXISTS(SELECT 1 FROM product_inventory WHERE product_id = products.id AND quantity > 0) AS hasStock
    FROM products WHERE is_active = 1 AND id IN (${productIds.map(() => '?').join(',')})
  `).all(...productIds).map((product) => [product.id, product]))
  if (products.size !== productIds.length) {
    const error = new Error('One or more products are unavailable.')
    error.status = 400
    throw error
  }
  return requestedItems.map(({ id, quantity }) => {
    const product = products.get(id)
    if (getProductReadiness(product).length) {
      const error = new Error('One or more products cannot be purchased because the product listing is incomplete.')
      error.status = 400
      throw error
    }
    return { ...product, value: product.price, quantity }
  })
}

function getShippingAddressMissingFields(address) {
  const missingFields = new Set()
  const requiredFields = [
    ['contactName', address?.name],
    ['contactEmail', address?.email],
    ['contactPhone', address?.phone],
    ['address', address?.address],
    ['district', address?.district],
    ['city', address?.city],
    ['province', address?.province],
    ['postalCode', address?.postalCode],
    ['country', address?.country],
  ]
  for (const [field, value] of requiredFields) {
    if (typeof value !== 'string' || !value.trim()) missingFields.add(field)
  }
  if (typeof address?.name === 'string' && (address.name.trim().length < 2 || address.name.trim().length > 120)) {
    missingFields.add('contactName')
  }
  if (typeof address?.email === 'string' && (
    address.email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.email.trim())
  )) missingFields.add('contactEmail')
  if (typeof address?.phone === 'string' && (
    address.phone.trim().length > 32 || !/^\+\d[\d\s().-]{6,30}$/.test(address.phone.trim())
  )) missingFields.add('contactPhone')
  if (typeof address?.address === 'string' && (
    address.address.trim().length < 10 || address.address.trim().length > 240
  )) missingFields.add('address')
  for (const field of ['district', 'city', 'province']) {
    if (typeof address?.[field] === 'string' && address[field].trim().length > 100) missingFields.add(field)
  }
  if (typeof address?.postalCode === 'string' && !/^\d{5}$/.test(address.postalCode.trim())) {
    missingFields.add('postalCode')
  }
  if (typeof address?.country === 'string' && address.country.trim() !== 'Indonesia') {
    missingFields.add('country')
  }
  return requiredFields.map(([field]) => field).filter((field) => missingFields.has(field))
}

function isSecureTrackingUrl(value) {
  if (typeof value !== 'string' || value.length > 500) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

function getSafeShipmentError(error) {
  if ([400, 502, 503].includes(error?.status) && typeof error.message === 'string') return error.message
  return 'Penyedia pengiriman gagal membuat pesanan.'
}

async function createMidtransSnapTransaction(transaction) {
  const apiUrl = midtransIsProduction
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions'
  const apiOrigin = new URL(apiUrl).origin
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${midtransServerKey}:`).toString('base64')}`,
    },
    body: JSON.stringify(transaction),
  })
  const result = await response.json()
  if (!response.ok || typeof result.token !== 'string' || typeof result.redirect_url !== 'string') {
    throw new Error('Midtrans Snap could not create a payment session.')
  }
  const redirectUrl = new URL(result.redirect_url)
  if (redirectUrl.protocol !== 'https:' || redirectUrl.origin !== apiOrigin) {
    throw new Error('Midtrans Snap returned an invalid redirect URL.')
  }
  return result.redirect_url
}

const asyncRoute = (handler) => (request, response, next) => {
  Promise.resolve(handler(request, response, next)).catch(next)
}

app.get('/api/health', (_request, response) => response.json({ status: 'ok' }))

app.post('/api/shipping/rates', shippingRatesLimiter, async (request, response) => {
  const { address, items } = request.body
  const missingFields = getShippingAddressMissingFields(address)
  if (missingFields.length) {
    return response.status(400).json({
      error: 'Alamat tujuan belum lengkap atau tidak valid.',
      missingFields,
    })
  }
  try {
    const shippingItems = getShippingItems(items)
    const subtotal = shippingItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
    if (!Number.isSafeInteger(subtotal)) {
      return response.status(400).json({ error: 'The order subtotal is outside the supported range.', missingFields: [] })
    }
    if (shippingProvider === 'none') return response.json({ rates: getFallbackShippingRates(subtotal) })
    if (shippingProvider !== 'biteship') {
      return response.status(503).json({
        error: 'Pengiriman belum dikonfigurasi. Hubungi admin.',
        missingFields: ['SHIPPING_PROVIDER'],
      })
    }
    const missingConfig = getMissingShippingConfigVariables(shippingConfig)
    if (missingConfig.length) {
      return response.status(503).json({
        error: 'Pengiriman belum dikonfigurasi. Hubungi admin.',
        missingFields: missingConfig,
      })
    }
    const carrierRates = await getShippingRates({ address, items: shippingItems, config: shippingConfig })
    const rates = carrierRates.map((rate) => ({
      ...rate,
      carrierPrice: rate.price,
      price: subtotal >= 8000000 ? 0 : rate.price,
    }))
    response.json({ rates })
  } catch (error) {
    const status = [400, 503, 502].includes(error.status) ? error.status : 502
    response.status(status).json({
      error: error.message || 'Penyedia pengiriman gagal memuat tarif.',
      missingFields: Array.isArray(error.missingFields) ? error.missingFields : [],
    })
  }
})

app.post('/api/payments/webhook', asyncRoute(async (request, response) => {
  if (!midtransSignatureSecretKey) {
    return response.status(503).json({ error: 'Midtrans webhook signature verification is not configured.' })
  }
  const notification = request.body
  if (!verifyMidtransSignature(notification, midtransSignatureSecretKey)) {
    return response.status(403).json({ error: 'Invalid Midtrans notification signature.' })
  }
  if (typeof notification.transaction_status !== 'string') {
    return response.status(400).json({ error: 'Midtrans notification is missing a transaction status.' })
  }
  const order = database.prepare(`
    SELECT id, total, payment_status AS paymentStatus, fulfillment_status AS fulfillmentStatus,
      midtrans_gross_amount AS midtransGrossAmount
    FROM orders WHERE midtrans_order_id = ? AND payment_method = 'midtrans'
  `).get(notification.order_id)
  if (!order) return response.status(404).json({ error: 'Midtrans order was not found.' })
  const grossAmount = parseMidtransGrossAmount(notification.gross_amount)
  if (grossAmount === null || grossAmount !== order.total || grossAmount !== order.midtransGrossAmount) {
    return response.status(400).json({ error: 'Midtrans amount does not match the order total.' })
  }

  const paymentStatus = mapMidtransTransactionStatus(notification.transaction_status, notification.fraud_status)
  if (paymentStatus === 'pending') return response.status(200).json({ success: true })
  let shouldCreateShipment = false
  database.transaction(() => {
    const currentOrder = database.prepare(`
      SELECT id, payment_status AS paymentStatus, fulfillment_status AS fulfillmentStatus
      FROM orders WHERE id = ?
    `).get(order.id)
    if (!currentOrder) return
    if (paymentStatus === 'paid') {
      if (currentOrder.paymentStatus !== 'paid') {
        const updated = database.prepare(`
          UPDATE orders SET payment_status = 'paid'
          WHERE id = ? AND payment_status = 'pending'
        `).run(order.id)
        if (!updated.changes) return
        recordSystemAudit('system', 'payment_status_changed', 'order', order.id, {
          provider: 'midtrans',
          from: currentOrder.paymentStatus,
          to: paymentStatus,
        })
      }
      if (shippingProvider === 'biteship') {
        const shipmentLock = database.prepare(`
          UPDATE orders SET shipping_booking_started_at = ?
          WHERE id = ? AND payment_status = 'paid'
            AND tracking_number IS NULL AND shipping_booking_started_at IS NULL
        `).run(Date.now(), order.id)
        shouldCreateShipment = shipmentLock.changes === 1
      }
    } else {
      const updated = database.prepare(`
        UPDATE orders SET payment_status = 'failed', fulfillment_status = 'cancelled'
        WHERE id = ? AND payment_status = 'pending' AND fulfillment_status = 'processing'
      `).run(order.id)
      if (!updated.changes) return
      const items = database.prepare(
        'SELECT product_id AS productId, size, quantity FROM order_items WHERE order_id = ?'
      ).all(order.id)
      const restoreStock = database.prepare(`
        UPDATE product_inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP
        WHERE product_id = ? AND size = ?
      `)
      for (const item of items) {
        restoreStock.run(item.quantity, item.productId, item.size)
      }
      recordSystemAudit('system', 'payment_status_changed', 'order', order.id, {
        provider: 'midtrans',
        from: currentOrder.paymentStatus,
        to: paymentStatus,
      })
    }
  })()
  if (shouldCreateShipment) {
    let shipmentSaved = false
    try {
      const shipmentOrder = database.prepare(`
        SELECT order_number AS orderNumber, shipping_address AS shippingAddress,
          shipping_rate_id AS shippingRateId
        FROM orders WHERE id = ?
      `).get(order.id)
      const items = database.prepare(`
        SELECT order_items.product_id AS id, order_items.product_name AS name,
          order_items.unit_price AS value, order_items.quantity,
          products.description, products.weight_grams AS weightGrams,
          products.length_cm AS lengthCm, products.width_cm AS widthCm,
          products.height_cm AS heightCm
        FROM order_items JOIN products ON products.id = order_items.product_id
        WHERE order_items.order_id = ? ORDER BY order_items.id
      `).all(order.id)
      const shipment = await createShipment({
        ...shipmentOrder,
        address: JSON.parse(shipmentOrder.shippingAddress),
        items,
      }, { config: shippingConfig })
      const savedShipment = database.prepare(`
        UPDATE orders
        SET shipping_carrier = ?, tracking_number = ?, tracking_url = ?, tracking_id = ?,
          shipping_booking_started_at = NULL, shipping_error = NULL
        WHERE id = ? AND payment_status = 'paid' AND tracking_number IS NULL
      `).run(shipment.carrier, shipment.trackingNumber, shipment.trackingUrl, shipment.trackingId, order.id)
      if (savedShipment.changes) {
        shipmentSaved = true
        recordSystemAudit('system', 'shipment_created', 'order', order.id, {
          provider: 'biteship',
          carrier: shipment.carrier,
          trackingNumber: shipment.trackingNumber,
        })
      }
    } catch (error) {
      const safeError = getSafeShipmentError(error)
      database.prepare(`
        UPDATE orders SET shipping_booking_started_at = NULL, shipping_error = ?
        WHERE id = ? AND tracking_number IS NULL
      `).run(safeError, order.id)
      recordSystemAudit('system', 'shipment_creation_failed', 'order', order.id, {
        provider: 'biteship',
        error: safeError,
      })
    }
    if (shipmentSaved) await sendShipmentEmail(order.id)
  }
  response.status(200).json({ success: true })
}))

app.post('/api/order-status', orderStatusLimiter, (request, response) => {
  const token = request.cookies[orderStatusCookie]
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
    return response.status(400).json({ error: 'A valid order status access token is required.' })
  }
  const order = database.prepare(`
    SELECT order_number AS orderNumber, total, currency_code AS currencyCode,
      payment_status AS paymentStatus
    FROM orders WHERE order_status_token_hash = ? AND payment_method = 'midtrans'
  `).get(hashToken(token))
  if (!order) return response.status(404).json({ error: 'Order status is unavailable.' })
  response.json({ order })
})

app.get('/api/settings/contact', (_request, response) => {
  const row = database.prepare('SELECT setting_value FROM site_settings WHERE setting_key = ?').get('contact')
  response.json({ contact: JSON.parse(row.setting_value) })
})

app.get('/api/admin/audit-logs', requireAdmin, (request, response) => {
  const rawLimit = request.query.limit
  const limit = rawLimit === undefined
    ? 30
    : typeof rawLimit === 'string' && /^[1-9]\d*$/.test(rawLimit)
      ? Number(rawLimit)
      : Number.NaN
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return response.status(400).json({ error: 'Limit must be an integer between 1 and 100.' })
  }

  const rawBefore = request.query.before
  let before = null
  if (rawBefore !== undefined) {
    if (typeof rawBefore !== 'string' || !/^[1-9]\d*$/.test(rawBefore)) {
      return response.status(400).json({ error: 'Before must be a positive integer.' })
    }
    before = Number(rawBefore)
    if (!Number.isSafeInteger(before)) {
      return response.status(400).json({ error: 'Before must be a positive integer.' })
    }
  }

  const pageRows = database.prepare(`
    SELECT id, actor_email AS actorEmail, action, entity_type AS entityType, entity_id AS entityId,
      details, created_at AS createdAt
    FROM admin_audit_logs
    ${before === null ? '' : 'WHERE id < ?'}
    ORDER BY id DESC LIMIT ?
  `).all(...(before === null ? [limit + 1] : [before, limit + 1]))
  const hasMore = pageRows.length > limit
  const pageRowsToReturn = pageRows.slice(0, limit)
  // Supplemental events can predate the page, so keep the cursor at the page boundary.
  const nextCursor = pageRowsToReturn.length
    ? pageRowsToReturn[pageRowsToReturn.length - 1].id
    : null
  const orderIds = [...new Set(pageRowsToReturn
    .filter((log) => log.entityType === 'order' && log.entityId)
    .map((log) => log.entityId))]

  let supplementalRows = []
  let supplementalTruncated = false
  if (orderIds.length > 0) {
    const orderPlaceholders = orderIds.map(() => '?').join(', ')
    const pageOrderIds = pageRowsToReturn
      .filter((log) => log.entityType === 'order')
      .map((log) => log.id)
    const pagePlaceholders = pageOrderIds.map(() => '?').join(', ')
    const supplementalQuery = database.prepare(`
      SELECT id, actor_email AS actorEmail, action, entity_type AS entityType, entity_id AS entityId,
        details, created_at AS createdAt
      FROM admin_audit_logs
      WHERE entity_type = 'order'
        AND entity_id IN (${orderPlaceholders})
        AND id NOT IN (${pagePlaceholders})
      ORDER BY id DESC
      LIMIT 201
    `)
    const additionalRows = supplementalQuery.all(...orderIds, ...pageOrderIds)
    supplementalTruncated = additionalRows.length > 200
    supplementalRows = additionalRows.slice(0, 200)
  }

  const logs = [...pageRowsToReturn, ...supplementalRows]
    .sort((left, right) => right.id - left.id)
    .map((log) => ({ ...log, details: JSON.parse(log.details) }))
  response.json({ logs, nextCursor, hasMore, supplementalTruncated })
})

app.patch('/api/admin/settings/contact', requireAdmin, (request, response) => {
  const result = validateContactDetails(request.body)
  if (result.error) return response.status(400).json({ error: result.error })
  database.prepare(`
    INSERT INTO site_settings (setting_key, setting_value, updated_at)
    VALUES ('contact', ?, CURRENT_TIMESTAMP)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP
  `).run(JSON.stringify(result.value))
  recordAdminAudit(request, 'updated', 'site_settings', 'contact', { fields: Object.keys(result.value) })
  response.json({ contact: result.value })
})

app.get('/api/products', (_request, response) => {
  const rows = database.prepare(`
    SELECT products.*
    FROM products WHERE products.is_active = 1 ORDER BY products.id
  `).all()
  const products = rows.map((row) => presentProduct(row, { publicView: true }))
    .filter((product) => product.missingFields.length === 0)
    .map((product) => {
      delete product.missingFields
      return product
    })
  response.json({ products })
})

function getPublicSiteBaseUrl(request) {
  return publicSiteUrl || appBaseUrl || `${request.protocol}://${request.get('host')}`
}

app.get('/sitemap.xml', (request, response) => {
  const products = database.prepare(`
    SELECT * FROM products WHERE is_active = 1 ORDER BY id
  `).all().map((row) => presentProduct(row, { publicView: true }))
    .filter((product) => product.missingFields.length === 0)
  const baseUrl = getPublicSiteBaseUrl(request)
  const productUrls = products.map(({ id }) => (
    `  <url><loc>${baseUrl}/?product=${id}</loc></url>`
  ))
  response.type('application/xml').send([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${baseUrl}/</loc></url>`,
    ...productUrls,
    '</urlset>',
    '',
  ].join('\n'))
})

app.get('/robots.txt', (request, response) => {
  const baseUrl = getPublicSiteBaseUrl(request)
  response.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\n\nSitemap: ${baseUrl}/sitemap.xml\n`)
})

app.get('/api/journal', (_request, response) => {
  const articles = database.prepare(`
    SELECT id, category, title, image, alt, excerpt, body, created_at AS createdAt
    FROM articles WHERE status = 'published' ORDER BY created_at DESC
  `).all()
  response.json({ articles })
})

app.get('/api/auth/me', (request, response) => {
  cleanExpiredSessions.run(Date.now())
  const adminToken = request.cookies[adminSessionCookie]
  const adminUser = adminToken ? getUserForSession.get(hashToken(adminToken), Date.now()) : null
  const customerToken = request.cookies[sessionCookie]
  const customerUser = customerToken ? getUserForSession.get(hashToken(customerToken), Date.now()) : null
  const user = adminUser?.role === 'admin' ? adminUser : customerUser?.role === 'customer' ? customerUser : null
  response.json({ user: user || null })
})

app.post('/api/auth/register', registrationLimiter, async (request, response, next) => {
  try {
    const name = typeof request.body.name === 'string' ? request.body.name.trim() : ''
    const email = request.body.email.trim().toLowerCase()
    const password = request.body.password
    if (name.length < 2 || name.length > 80) return response.status(400).json({ error: 'Enter a name between 2 and 80 characters.' })
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return response.status(400).json({ error: 'Enter a valid email address.' })
    if (password.length < 8 || password.length > 128 || Buffer.byteLength(password, 'utf8') > 72) {
      return response.status(400).json({ error: 'Password must be 8 to 128 characters and no more than 72 UTF-8 bytes.' })
    }

    const passwordHash = await bcrypt.hash(password, 12)
    const result = database.prepare('INSERT INTO users (name, email, password_hash, email_verified_at) VALUES (?, ?, ?, NULL)')
      .run(name, email, passwordHash)
    const token = createOneTimeToken('email_verification_tokens', result.lastInsertRowid, Date.now() + verificationDuration)
    const url = `${appBaseUrl || 'http://localhost:5173'}/?verifyEmail=${token}`
    const emailSent = await sendEmail({
      to: email,
      subject: 'Verify your AUREVÉ account',
      text: `Verify your email address within 24 hours: ${url}`,
    })
    if (!emailSent) {
      database.prepare('DELETE FROM users WHERE id = ?').run(result.lastInsertRowid)
      return response.status(502).json({ error: 'Unable to send verification email. Please try again.' })
    }
    response.status(201).json({ message: 'Account created. Check your email to verify your account before signing in.' })
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return response.status(201).json({ message: 'Account created. Check your email to verify your account before signing in.' })
    }
    next(error)
  }
})

app.post('/api/auth/verify-email', emailActionLimiter, (request, response) => {
  const token = typeof request.body.token === 'string' ? request.body.token : ''
  if (!/^[a-f0-9]{64}$/.test(token)) return response.status(400).json({ error: 'This verification link is invalid or has expired.' })
  const verification = database.prepare(`
    SELECT user_id AS userId FROM email_verification_tokens
    WHERE token_hash = ? AND expires_at > ?
  `).get(hashToken(token), Date.now())
  if (!verification) return response.status(400).json({ error: 'This verification link is invalid or has expired.' })
  database.transaction(() => {
    database.prepare('UPDATE users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = ? AND role = ?')
      .run(verification.userId, 'customer')
    database.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(verification.userId)
  })()
  response.json({ message: 'Email verified. You can now sign in.' })
})

app.post('/api/auth/resend-verification', emailActionLimiter, (request, response) => {
  const email = typeof request.body.email === 'string' && request.body.email.length <= 254
    ? request.body.email.trim().toLowerCase()
    : ''
  const user = database.prepare(`
    SELECT id, email FROM users WHERE email = ? AND role = 'customer' AND email_verified_at IS NULL
  `).get(email)
  if (user) {
    const token = createOneTimeToken('email_verification_tokens', user.id, Date.now() + verificationDuration)
    const url = `${appBaseUrl || 'http://localhost:5173'}/?verifyEmail=${token}`
    void sendEmail({
      to: user.email,
      subject: 'Verify your AUREVÉ account',
      text: `Verify your email address within 24 hours: ${url}`,
    })
  }
  response.json({ message: 'If the account needs verification, an email has been sent.' })
})

app.post('/api/auth/login', customerAuthLimiter, customerLoginEmailLimiter, async (request, response, next) => {
  try {
    if (typeof request.body.email !== 'string' || typeof request.body.password !== 'string') {
      return response.status(400).json({ error: 'Enter a valid email address and password.' })
    }
    const email = request.body.email.trim().toLowerCase()
    const password = request.body.password
    if (email.length > 254 || password.length > 128 || Buffer.byteLength(password, 'utf8') > 72) {
      return response.status(400).json({ error: 'Enter a valid email address and password.' })
    }
    const user = database.prepare('SELECT id, name, email, password_hash, role, email_verified_at FROM users WHERE email = ?').get(email)
    const passwordHash = user?.role === 'customer' ? user.password_hash : dummyPasswordHash
    if (!(await bcrypt.compare(password, passwordHash))) {
      return response.status(401).json({ error: 'Email or password is incorrect.' })
    }
    if (!user.email_verified_at) {
      return response.status(403).json({ error: 'Please verify your email before signing in.' })
    }

    issueSession(response, user.id)
    response.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } })
  } catch (error) {
    next(error)
  }
})

app.post('/api/auth/forgot-password', emailActionLimiter, (request, response) => {
  const email = typeof request.body.email === 'string' && request.body.email.length <= 254
    ? request.body.email.trim().toLowerCase()
    : ''
  const user = database.prepare(`
    SELECT id, email FROM users WHERE email = ? AND role = 'customer'
  `).get(email)
  if (user) {
    const token = createOneTimeToken('password_reset_tokens', user.id, Date.now() + passwordResetDuration)
    const url = `${appBaseUrl || 'http://localhost:5173'}/?resetPassword=${token}`
    void sendEmail({
      to: user.email,
      subject: 'Reset your AUREVÉ password',
      text: `Reset your password within one hour: ${url}`,
    })
  }
  response.json({ message: 'If an account exists for that email, password reset instructions have been sent.' })
})

app.post('/api/auth/reset-password', emailActionLimiter, async (request, response, next) => {
  try {
    const token = typeof request.body.token === 'string' ? request.body.token : ''
    const password = typeof request.body.password === 'string' ? request.body.password : ''
    if (password.length < 8 || password.length > 128 || Buffer.byteLength(password, 'utf8') > 72) {
      return response.status(400).json({ error: 'Password must be 8 to 128 characters and no more than 72 UTF-8 bytes.' })
    }
    if (!/^[a-f0-9]{64}$/.test(token)) return response.status(400).json({ error: 'This reset link is invalid or has expired.' })
    const reset = database.prepare(`
      SELECT user_id AS userId FROM password_reset_tokens
      WHERE token_hash = ? AND expires_at > ?
    `).get(hashToken(token), Date.now())
    if (!reset) return response.status(400).json({ error: 'This reset link is invalid or has expired.' })

    const passwordHash = await bcrypt.hash(password, 12)
    database.transaction(() => {
      database.prepare('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP) WHERE id = ? AND role = ?')
        .run(passwordHash, reset.userId, 'customer')
      database.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(reset.userId)
      database.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(reset.userId)
      database.prepare('DELETE FROM sessions WHERE user_id = ?').run(reset.userId)
    })()
    response.json({ message: 'Password updated. Please sign in with your new password.' })
  } catch (error) {
    next(error)
  }
})

app.post('/api/admin/auth/login', adminLoginLimiter, adminLoginEmailLimiter, async (request, response, next) => {
  try {
    if (typeof request.body.email !== 'string' || typeof request.body.password !== 'string') {
      return response.status(400).json({ error: 'Enter a valid email address and password.' })
    }
    const email = typeof request.body.email === 'string' ? request.body.email.trim().toLowerCase() : ''
    const password = typeof request.body.password === 'string' ? request.body.password : ''
    if (email.length > 254 || password.length > 128 || Buffer.byteLength(password, 'utf8') > 72) {
      return response.status(400).json({ error: 'Enter a valid email address and password.' })
    }
    const user = database.prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ?').get(email)
    const passwordHash = user?.role === 'admin' ? user.password_hash : dummyPasswordHash
    if (!(await bcrypt.compare(password, passwordHash))) {
      return response.status(401).json({ error: 'Email or password is incorrect.' })
    }

    issueSession(response, user.id, adminSessionCookie)
    response.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } })
  } catch (error) {
    next(error)
  }
})

app.post('/api/auth/logout', (request, response) => {
  const token = request.cookies[sessionCookie]
  if (token) database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
  response.clearCookie(sessionCookie, { httpOnly: true, sameSite: 'lax', secure: production, path: '/' })
  response.clearCookie(orderStatusCookie, { httpOnly: true, sameSite: 'lax', secure: production, path: '/api' })
  response.json({ success: true })
})

app.post('/api/admin/auth/logout', (request, response) => {
  const token = request.cookies[adminSessionCookie]
  if (token) database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
  response.clearCookie(adminSessionCookie, { httpOnly: true, sameSite: production ? 'lax' : 'strict', secure: production, path: '/' })
  response.json({ success: true })
})

app.post('/api/checkout', checkoutLimiter, asyncRoute(async (request, response) => {
  const token = request.cookies[sessionCookie]
  const sessionUser = token ? getUserForSession.get(hashToken(token), Date.now()) : null
  const checkoutUser = sessionUser?.role === 'customer' ? sessionUser : null
  const { items, address, shippingRateId, shippingRatePrice, shippingPrice, paymentMethod, orderStatusToken } = request.body
  const idempotencyKey = request.get('Idempotency-Key') || ''
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(idempotencyKey)) {
    return response.status(400).json({ error: 'A valid checkout idempotency key is required.' })
  }
  const idempotencyKeyHash = hashToken(idempotencyKey)
  const addressFields = ['name', 'email', 'phone', 'address', 'district', 'city', 'province', 'postalCode', 'country']
  const missingAddressFields = getShippingAddressMissingFields(address)
  if (missingAddressFields.length > 0) {
    return response.status(400).json({
      error: 'Complete all contact and delivery details.',
      missingFields: missingAddressFields,
    })
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
    return response.status(400).json({ error: 'Your bag is empty or contains too many items.' })
  }
  const requestedQuantity = items.reduce((sum, item) => sum + (typeof item?.quantity === 'number' ? item.quantity : 0), 0)
  if (requestedQuantity > 20) return response.status(400).json({ error: 'An order can reserve at most 20 units.' })
  if (typeof shippingRateId !== 'string' || !shippingRateId || shippingRateId.length > 120
    || !Number.isSafeInteger(shippingRatePrice) || shippingRatePrice < 0
    || !Number.isSafeInteger(shippingPrice) || shippingPrice < 0) {
    return response.status(400).json({ error: 'Choose a valid shipping rate.' })
  }
  if (!['sandbox', 'midtrans'].includes(paymentMethod)) return response.status(400).json({ error: 'Choose a valid payment method.' })
  if (paymentMethod === 'midtrans' && !midtransServerKey) {
    return response.status(503).json({ error: 'Midtrans payments are not configured. Set MIDTRANS_SERVER_KEY to enable them.' })
  }
  if (paymentMethod === 'midtrans' && !midtransSignatureSecretKey) {
    return response.status(503).json({ error: 'Midtrans payments are not configured. Set MIDTRANS_SIGNATURE_SECRET_KEY to enable them.' })
  }
  if (paymentMethod === 'midtrans' && !/^[a-f0-9]{64}$/i.test(orderStatusToken || '')) {
    return response.status(400).json({ error: 'A valid order status access token is required.' })
  }

  const requestedItems = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return response.status(400).json({ error: 'One or more items in your bag are invalid.' })
    }
    const productId = Number(item.id)
    const quantity = item.quantity
    if (!Number.isSafeInteger(productId) || productId < 1 || typeof item.size !== 'string'
      || typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      return response.status(400).json({ error: 'One or more items in your bag are invalid.' })
    }
    requestedItems.push({ id: productId, size: item.size, quantity })
  }
  const canonicalItems = [...requestedItems].sort((first, second) => first.id - second.id
    || first.size.localeCompare(second.size) || first.quantity - second.quantity)
  const normalizedAddress = Object.fromEntries(addressFields.map((field) => [field, address[field].trim()]))
  normalizedAddress.email = normalizedAddress.email.toLowerCase()
  const activeReservationWhere = `
    payment_status IN ('sandbox_pending', 'pending')
    AND fulfillment_status = 'processing'
    AND (reservation_expires_at IS NULL OR reservation_expires_at > ?)
  `
  const reservationLimitParams = [Date.now(), normalizedAddress.email.toLowerCase()]
  const pendingForEmail = database.prepare(`SELECT COUNT(*) AS count FROM orders WHERE ${activeReservationWhere} AND customer_email = ?`).get(...reservationLimitParams).count
  const pendingForIp = database.prepare(`SELECT COUNT(*) AS count FROM orders WHERE ${activeReservationWhere} AND checkout_ip = ?`).get(Date.now(), request.ip).count
  if (pendingForEmail >= 3 || pendingForIp >= 3) return response.status(429).json({ error: 'Too many unpaid orders are already reserving stock. Complete or wait for an existing order to expire.' })
  const requestFingerprint = createHash('sha256').update(JSON.stringify({
    userId: checkoutUser?.id ?? null,
    items: canonicalItems,
    address: normalizedAddress,
    shippingRateId,
    shippingRatePrice,
    shippingPrice,
    orderStatusTokenHash: paymentMethod === 'midtrans' ? hashToken(orderStatusToken) : null,
    paymentMethod,
  })).digest('hex')
  const getExistingCheckout = () => database.prepare(`
    SELECT orders.id, orders.order_number AS orderNumber, orders.subtotal, orders.shipping, orders.total,
      orders.currency_code AS currencyCode, orders.payment_status AS paymentStatus,
      orders.shipping_method AS shippingMethod, orders.shipping_carrier AS shippingCarrier,
      orders.shipping_service AS shippingService, orders.payment_method AS paymentMethod,
      orders.shipping_estimate AS shippingEstimate,
      orders.midtrans_redirect_url AS midtransRedirectUrl,
      checkout_idempotency.request_fingerprint AS requestFingerprint
    FROM checkout_idempotency JOIN orders ON orders.id = checkout_idempotency.order_id
    WHERE checkout_idempotency.key_hash = ?
  `).get(idempotencyKeyHash)
  const sendExistingCheckout = (existing) => {
    if (existing.requestFingerprint !== requestFingerprint) {
      return response.status(409).json({ error: 'This checkout key was already used for different order details. Start checkout again.' })
    }
    if (existing.paymentMethod === 'midtrans' && !existing.midtransRedirectUrl) {
      return response.status(409).json({ error: 'The Midtrans payment session is still initializing. Try again shortly.' })
    }
    const remainingStock = database.prepare(`
      SELECT order_items.product_id AS productId, order_items.size, product_inventory.quantity
      FROM order_items JOIN product_inventory
        ON product_inventory.product_id = order_items.product_id AND product_inventory.size = order_items.size
      WHERE order_items.order_id = ?
    `).all(existing.id)
    if (existing.paymentMethod === 'midtrans') issueOrderStatusCookie(response, orderStatusToken)
    return response.status(201).json({
      order: {
        id: existing.id,
        orderNumber: existing.orderNumber,
        subtotal: existing.subtotal,
        shipping: existing.shipping,
        total: existing.total,
        currencyCode: existing.currencyCode,
        paymentStatus: existing.paymentStatus,
        shippingMethod: existing.shippingMethod,
        shippingCarrier: existing.shippingCarrier,
        shippingService: existing.shippingService,
        shippingEstimate: existing.shippingEstimate,
      },
      remainingStock,
      payment: existing.paymentMethod === 'midtrans'
        ? { mode: 'midtrans', redirect_url: existing.midtransRedirectUrl }
        : { mode: 'sandbox', charged: false },
    })
  }
  const existingCheckout = getExistingCheckout()
  if (existingCheckout) return sendExistingCheckout(existingCheckout)

  const normalizedItems = []
  const productIds = [...new Set(requestedItems.map((item) => item.id))]
  const products = new Map(
    database.prepare(`
      SELECT products.*,
        EXISTS(SELECT 1 FROM product_inventory WHERE product_id = products.id AND quantity > 0) AS hasStock
      FROM products WHERE products.id IN (${productIds.map(() => '?').join(',')})
    `)
      .all(...productIds)
      .map((p) => [p.id, p])
  )
  const inventoryRows = database.prepare(
    'SELECT product_id, size, quantity FROM product_inventory WHERE (product_id, size) IN (' +
      requestedItems.map(() => '(?, ?)').join(', ') +
    ')'
  ).all(...requestedItems.flatMap((item) => [item.id, item.size]))
  const inventory = new Map(
    inventoryRows.map((row) => [`${row.product_id}:${row.size}`, row.quantity])
  )

  for (const item of requestedItems) {
    const productRow = products.get(item.id)
    if (!productRow || !productRow.is_active || !JSON.parse(productRow.sizes).includes(item.size)) {
      return response.status(400).json({ error: 'One or more items in your bag are invalid.' })
    }
    if (getProductReadiness(productRow).some((field) => field !== 'stock')) {
      return response.status(400).json({
        error: 'One or more products cannot be purchased because the product listing is incomplete.',
      })
    }
    const quantity = inventory.get(`${item.id}:${item.size}`) ?? 0
    if (quantity < item.quantity) {
      return response.status(409).json({ error: `${productRow.name} in size ${item.size} is out of stock or no longer has enough units.` })
    }
    normalizedItems.push({ ...item, product: productRow })
  }

  const subtotal = normalizedItems.reduce((sum, item) => sum + item.product.price * item.quantity, 0)
  let carrierRates
  if (shippingProvider === 'none') {
    carrierRates = getFallbackShippingRates(subtotal)
  } else if (shippingProvider === 'biteship') {
    const missingConfig = getMissingShippingConfigVariables(shippingConfig)
    if (missingConfig.length) {
      return response.status(503).json({
        error: 'Pengiriman belum dikonfigurasi. Hubungi admin.',
        missingFields: missingConfig,
      })
    }
    try {
      const shippingItems = getShippingItems(requestedItems)
      carrierRates = await getShippingRates({ address: normalizedAddress, items: shippingItems, config: shippingConfig })
    } catch (error) {
      const status = [400, 503, 502].includes(error.status) ? error.status : 502
      return response.status(status).json({
        error: error.message || 'Penyedia pengiriman gagal memuat tarif.',
        missingFields: Array.isArray(error.missingFields) ? error.missingFields : [],
      })
    }
  } else {
    return response.status(503).json({
      error: 'Pengiriman belum dikonfigurasi. Hubungi admin.',
      missingFields: ['SHIPPING_PROVIDER'],
    })
  }
  const selectedRate = carrierRates.find((rate) => rate.id === shippingRateId)
  if (!selectedRate) {
    return response.status(409).json({
      error: 'The selected shipping rate is no longer available. Refresh delivery options.',
      missingFields: [],
    })
  }
  const shipping = shippingProvider === 'none'
    ? selectedRate.price
    : subtotal >= 8000000 ? 0 : selectedRate.price
  if (selectedRate.price !== shippingRatePrice || shipping !== shippingPrice) {
    return response.status(409).json({
      error: 'The shipping rate changed. Choose a delivery option again.',
      missingFields: [],
    })
  }
  const total = subtotal + shipping
  if (!Number.isSafeInteger(total)) {
    return response.status(400).json({ error: 'The order total is outside the supported range.' })
  }
  const shippingCarrier = selectedRate.courier
  const shippingService = selectedRate.service
  const courierCode = getCourierCode(shippingRateId) || getCourierCode(shippingCarrier)
  const shippingEstimate = selectedRate.etd || null
  const orderShippingMethod = shippingProvider === 'none' ? shippingRateId : 'carrier'
  const orderNumber = `AUR-${randomBytes(paymentMethod === 'midtrans' ? 16 : 4).toString('hex').toUpperCase()}`
  const createOrder = database.transaction(() => {
    const alreadyCreated = getExistingCheckout()
    if (alreadyCreated) {
      if (alreadyCreated.requestFingerprint !== requestFingerprint) {
        const conflict = new Error('This checkout key was already used for different order details. Start checkout again.')
        conflict.status = 409
        throw conflict
      }
      return { existingOrder: true, order: alreadyCreated }
    }
    const reserveStock = database.prepare(`
      UPDATE product_inventory SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP
      WHERE product_id = ? AND size = ? AND quantity >= ?
    `)
    for (const item of normalizedItems) {
      if (!reserveStock.run(item.quantity, item.id, item.size, item.quantity).changes) {
        const stockError = new Error(`${item.product.name} in size ${item.size} is no longer available.`)
        stockError.status = 409
        throw stockError
      }
    }
    const reservationExpiresAt = Date.now() + (orderReservationMinutes * 60 * 1000)
    const initialPaymentStatus = paymentMethod === 'midtrans' ? 'pending' : 'sandbox_pending'
    const midtransOrderId = paymentMethod === 'midtrans' ? orderNumber : null
    const midtransGrossAmount = paymentMethod === 'midtrans' ? total : null
    const result = database.prepare(`
      INSERT INTO orders (
        order_number, user_id, subtotal, shipping, total, shipping_method, shipping_address,
        shipping_carrier, shipping_service, shipping_rate_id, courier_code, shipping_estimate, payment_method, payment_status,
        midtrans_order_id, midtrans_gross_amount, order_status_token_hash,
        reservation_expires_at, checkout_ip, customer_email, currency_code
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IDR')
    `).run(
      orderNumber,
      checkoutUser?.id ?? null,
      subtotal,
      shipping,
      total,
      orderShippingMethod,
      JSON.stringify(normalizedAddress),
      shippingCarrier,
      shippingService,
      shippingRateId,
      courierCode || null,
      shippingEstimate,
      paymentMethod,
      initialPaymentStatus,
      midtransOrderId,
      midtransGrossAmount,
      paymentMethod === 'midtrans' ? hashToken(orderStatusToken) : null,
      reservationExpiresAt,
      request.ip,
      normalizedAddress.email,
    )
    const insertItem = database.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, size, quantity)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    for (const item of normalizedItems) {
      insertItem.run(result.lastInsertRowid, item.id, item.product.name, item.product.price, item.size, item.quantity)
    }
    database.prepare('INSERT INTO checkout_idempotency (key_hash, request_fingerprint, order_id) VALUES (?, ?, ?)')
      .run(idempotencyKeyHash, requestFingerprint, result.lastInsertRowid)
    const inventoryAfterReserve = new Map(
      database.prepare(
        'SELECT product_id, size, quantity FROM product_inventory WHERE (product_id, size) IN (' +
          normalizedItems.map(() => '(?, ?)').join(', ') +
        ')'
      ).all(...normalizedItems.flatMap((item) => [item.id, item.size]))
        .map((row) => [`${row.product_id}:${row.size}`, row.quantity])
    )
    const remainingStock = normalizedItems.map((item) => ({
      productId: item.id,
      size: item.size,
      quantity: inventoryAfterReserve.get(`${item.id}:${item.size}`) ?? 0,
    }))
    return {
      existingOrder: false,
      order: {
        id: result.lastInsertRowid,
        orderNumber,
        subtotal,
        shipping,
        total,
        currencyCode: 'IDR',
        paymentStatus: initialPaymentStatus,
        shippingMethod: orderShippingMethod,
        shippingCarrier,
        shippingService,
        shippingRateId,
        shippingEstimate,
        reservationExpiresAt,
      },
      remainingStock,
    }
  })

  const createdOrder = createOrder()
  if (createdOrder.existingOrder) return sendExistingCheckout(createdOrder.order)
  if (paymentMethod === 'midtrans') {
    const itemDetails = normalizedItems.map((item) => ({
      id: String(item.id),
      price: item.product.price,
      quantity: item.quantity,
      name: item.product.name,
    }))
    if (shipping > 0) {
      itemDetails.push({ id: 'shipping', price: shipping, quantity: 1, name: 'Shipping' })
    }
    const publicBaseUrl = appBaseUrl || `${request.protocol}://${request.get('host')}`.replace(/\/+$/, '')
    try {
      const redirectUrl = await createMidtransSnapTransaction({
        transaction_details: {
          order_id: createdOrder.order.orderNumber,
          gross_amount: createdOrder.order.total,
        },
        customer_details: {
          first_name: normalizedAddress.name,
          email: normalizedAddress.email,
          phone: normalizedAddress.phone,
        },
        item_details: itemDetails,
        callbacks: { finish: `${publicBaseUrl}/?view=order-status` },
      })
      database.prepare('UPDATE orders SET midtrans_redirect_url = ? WHERE id = ?')
        .run(redirectUrl, createdOrder.order.id)
      issueOrderStatusCookie(response, orderStatusToken)
      return response.status(201).json({
        order: createdOrder.order,
        remainingStock: createdOrder.remainingStock,
        payment: { mode: 'midtrans', redirect_url: redirectUrl },
      })
    } catch {
      database.transaction(() => {
        const failed = database.prepare(`
          UPDATE orders
          SET payment_status = 'failed', fulfillment_status = 'cancelled'
          WHERE id = ? AND payment_status = 'pending' AND fulfillment_status = 'processing'
        `).run(createdOrder.order.id)
        if (!failed.changes) return
        const itemsToRestore = database.prepare(
          'SELECT product_id AS productId, size, quantity FROM order_items WHERE order_id = ?'
        ).all(createdOrder.order.id)
        const restoreStock = database.prepare(`
          UPDATE product_inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP
          WHERE product_id = ? AND size = ?
        `)
        for (const item of itemsToRestore) {
          restoreStock.run(item.quantity, item.productId, item.size)
        }
        database.prepare('DELETE FROM checkout_idempotency WHERE key_hash = ? AND order_id = ?')
          .run(idempotencyKeyHash, createdOrder.order.id)
        recordSystemAudit('system', 'payment_initialization_failed', 'order', createdOrder.order.id, { provider: 'midtrans' })
      })()
      return response.status(502).json({ error: 'Unable to start Midtrans payment. The stock reservation has been released.' })
    }
  }
  response.status(201).json({
    order: createdOrder.order,
    remainingStock: createdOrder.remainingStock,
    payment: { mode: 'sandbox', charged: false },
  })
}))

app.get('/api/orders', requireUser, (request, response) => {
  const orders = database.prepare(`
    SELECT id, order_number AS orderNumber, subtotal, shipping, total, currency_code AS currencyCode, shipping_method AS shippingMethod,
      payment_status AS paymentStatus, fulfillment_status AS fulfillmentStatus, refund_status AS refundStatus,
      shipping_carrier AS shippingCarrier, shipping_service AS shippingService,
      shipping_estimate AS shippingEstimate,
      tracking_number AS trackingNumber, tracking_url AS trackingUrl,
      shipping_status AS shippingStatus, shipping_status_updated_at AS shippingStatusUpdatedAt,
      shipping_last_checked_at AS shippingLastCheckedAt,
      created_at AS createdAt
    FROM orders WHERE user_id = ? ORDER BY created_at DESC
  `).all(request.user.id)
  const getItems = database.prepare(`
    SELECT product_name AS name, unit_price AS unitPrice, size, quantity
    FROM order_items WHERE order_id = ? ORDER BY id
  `)
  response.json({ orders: orders.map((order) => ({ ...order, items: getItems.all(order.id) })) })
})

app.get('/api/orders/:orderNumber/tracking', asyncRoute(async (request, response) => {
  const orderNumber = typeof request.params.orderNumber === 'string' ? request.params.orderNumber.trim() : ''
  if (!orderNumber || orderNumber.length > 64) return response.status(404).json({ error: 'Pesanan tidak ditemukan.' })

  const sessionToken = request.cookies[sessionCookie]
  const sessionUser = sessionToken ? getUserForSession.get(hashToken(sessionToken), Date.now()) : null
  let order
  if (sessionUser) {
    if (sessionUser.role !== 'customer') return response.status(403).json({ error: 'Akses pelacakan tidak tersedia.' })
    order = getOrderForTracking(orderNumber)
    if (!order || order.userId !== sessionUser.id) return response.status(404).json({ error: 'Pesanan tidak ditemukan.' })
  } else {
    const token = request.cookies[orderStatusCookie]
    if (!token) return response.status(401).json({ error: 'Token akses pesanan diperlukan.' })
    order = database.prepare(`
      SELECT id, order_number AS orderNumber, user_id AS userId,
        order_status_token_hash AS orderStatusTokenHash,
        payment_method AS paymentMethod, tracking_number AS waybill,
        courier_code AS courierCode, shipping_rate_id AS shippingRateId,
        shipping_carrier AS shippingCarrier, shipping_status AS shippingStatus,
        shipping_status_updated_at AS shippingStatusUpdatedAt,
        shipping_last_checked_at AS shippingLastCheckedAt,
        shipping_estimate AS shippingEstimate
      FROM orders
      WHERE order_number = ? AND user_id IS NULL AND order_status_token_hash = ?
    `).get(orderNumber, hashToken(token))
    if (!order) return response.status(404).json({ error: 'Pesanan tidak ditemukan.' })
  }

  let providerUnavailable = false
  const lastCheckedAt = Date.parse(order.shippingLastCheckedAt || '')
  const cacheIsFresh = Number.isFinite(lastCheckedAt)
    && Date.now() - lastCheckedAt < shippingTrackingCacheMinutes * 60 * 1000
  if (order.waybill && !cacheIsFresh) {
    const result = await refreshOrderTracking(order)
    providerUnavailable = !result.success
    order = getOrderForTracking(orderNumber)
  }
  response.json({ tracking: getTrackingResponse(order, providerUnavailable) })
}))

app.get('/api/favorites', requireUser, (request, response) => {
  const favorites = database.prepare('SELECT product_id AS productId FROM favorites WHERE user_id = ? ORDER BY created_at DESC, product_id')
    .all(request.user.id)
  response.json({ productIds: favorites.map(({ productId }) => productId) })
})

app.post('/api/favorites/:productId', requireUser, (request, response) => {
  const productId = Number(request.params.productId)
  if (!Number.isSafeInteger(productId) || productId < 1) return response.status(404).json({ error: 'Product not found.' })
  const product = database.prepare('SELECT id FROM products WHERE id = ?').get(productId)
  if (!product) return response.status(404).json({ error: 'Product not found.' })
  database.prepare('INSERT OR IGNORE INTO favorites (user_id, product_id) VALUES (?, ?)').run(request.user.id, productId)
  response.status(200).json({ success: true })
})

app.delete('/api/favorites/:productId', requireUser, (request, response) => {
  const productId = Number(request.params.productId)
  if (!Number.isSafeInteger(productId) || productId < 1) return response.status(404).json({ error: 'Product not found.' })
  const product = database.prepare('SELECT id FROM products WHERE id = ?').get(productId)
  if (!product) return response.status(404).json({ error: 'Product not found.' })
  database.prepare('DELETE FROM favorites WHERE user_id = ? AND product_id = ?').run(request.user.id, productId)
  response.json({ success: true })
})

app.get('/api/admin/products', requireAdmin, (_request, response) => {
  const rows = database.prepare(`
    SELECT products.*,
      COALESCE((
        SELECT SUM(order_items.quantity)
        FROM order_items JOIN orders ON orders.id = order_items.order_id
        WHERE order_items.product_id = products.id
          AND orders.fulfillment_status != 'cancelled'
          AND orders.payment_status != 'expired'
      ), 0) AS units_sold
    FROM products ORDER BY updated_at DESC, id DESC
  `).all()
  response.json({ products: rows.map(presentProduct) })
})

app.post('/api/admin/products', requireAdmin, (request, response) => {
  const result = validateProduct(request.body)
  if (result.error) return response.status(400).json({ error: result.error })
  const product = result.value
  const createProduct = database.transaction(() => {
    const insert = database.prepare(`
      INSERT INTO products (
        name, price, currency_code, category, color, material, audience, sizes, gallery, description,
        weight_grams, length_cm, width_cm, height_cm, is_featured
      ) VALUES (
        @name, @price, 'IDR', @category, @color, @material, @audience, @sizes, @gallery, @description,
        @weightGrams, @lengthCm, @widthCm, @heightCm, @isFeatured
      )
    `).run({ ...product, sizes: JSON.stringify(product.sizes), gallery: JSON.stringify(product.gallery) })
    syncProductInventory(insert.lastInsertRowid, product.sizes)
    return database.prepare('SELECT * FROM products WHERE id = ?').get(insert.lastInsertRowid)
  })
  const created = createProduct()
  recordAdminAudit(request, 'created', 'product', created.id)
  response.status(201).json({ product: presentProduct(created) })
})

app.patch('/api/admin/products/:id', requireAdmin, (request, response) => {
  const productId = Number(request.params.id)
  const existing = database.prepare('SELECT * FROM products WHERE id = ?').get(productId)
  if (!existing) return response.status(404).json({ error: 'Product not found.' })
  if (typeof request.body.isActive === 'boolean') {
    if (request.body.isActive) {
      const missingFields = presentProduct(existing).missingFields
      if (missingFields.length) {
        return response.status(409).json({
          error: 'Lengkapi data produk sebelum menayangkannya.',
          missingFields,
        })
      }
    }
    database.prepare('UPDATE products SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(Number(request.body.isActive), productId)
  } else {
    const result = validateProduct(request.body)
    if (result.error) return response.status(400).json({ error: result.error })
    const product = result.value
    database.transaction(() => {
      database.prepare(`
        UPDATE products SET name = @name, price = @price, currency_code = 'IDR', category = @category, color = @color,
          material = @material, audience = @audience, sizes = @sizes, gallery = @gallery,
          description = @description, weight_grams = @weightGrams, length_cm = @lengthCm,
          width_cm = @widthCm, height_cm = @heightCm, is_featured = @isFeatured,
          updated_at = CURRENT_TIMESTAMP WHERE id = @id
      `).run({ ...product, sizes: JSON.stringify(product.sizes), gallery: JSON.stringify(product.gallery), id: productId })
      syncProductInventory(productId, product.sizes)
    })()
  }
  recordAdminAudit(request, request.body.isActive === undefined ? 'updated' : request.body.isActive ? 'activated' : 'deactivated', 'product', productId, {
    fields: Object.keys(request.body).sort(),
  })
  response.json({ product: presentProduct(database.prepare('SELECT * FROM products WHERE id = ?').get(productId)) })
})

app.delete('/api/admin/products/:id', requireAdmin, (request, response) => {
  const productId = Number(request.params.id)
  const product = database.prepare('SELECT id, name FROM products WHERE id = ?').get(productId)
  if (!product) return response.status(404).json({ error: 'Product not found.' })
  const referenced = database.prepare('SELECT 1 FROM order_items WHERE product_id = ? LIMIT 1').get(productId)
  if (referenced) return response.status(409).json({ error: 'Products with existing orders cannot be deleted. Hide it instead.' })
  database.transaction(() => {
    database.prepare('DELETE FROM products WHERE id = ?').run(productId)
    database.prepare('INSERT OR IGNORE INTO cms_deleted_entities (entity_type, entity_id) VALUES (?, ?)').run('product', String(productId))
    recordAdminAudit(request, 'deleted', 'product', productId, { name: product.name })
  })()
  response.json({ success: true })
})

app.patch('/api/admin/products/:id/inventory', requireAdmin, (request, response) => {
  const productId = Number(request.params.id)
  const product = database.prepare('SELECT id, sizes FROM products WHERE id = ?').get(productId)
  if (!product) return response.status(404).json({ error: 'Product not found.' })
  const sizes = JSON.parse(product.sizes)
  const stockBySize = request.body.stockBySize
  const expectedStockBySize = request.body.expectedStockBySize
  if (!stockBySize || typeof stockBySize !== 'object' || Array.isArray(stockBySize)
    || !expectedStockBySize || typeof expectedStockBySize !== 'object' || Array.isArray(expectedStockBySize)
    || Object.keys(stockBySize).length !== sizes.length
    || sizes.some((size) => !Object.hasOwn(stockBySize, size)
      || !Number.isInteger(stockBySize[size]) || stockBySize[size] < 0 || stockBySize[size] > 100000)) {
    return response.status(400).json({ error: 'Enter a whole-number stock quantity from 0 to 100000 for every available size.' })
  }

  const currentStock = database.prepare(`
    SELECT size, quantity FROM product_inventory WHERE product_id = ?
  `).all(productId)
  const currentMap = Object.fromEntries(currentStock.map((row) => [row.size, row.quantity]))
  if (sizes.some((size) => (currentMap[size] ?? 0) !== (expectedStockBySize[size] ?? 0))) {
    return response.status(409).json({
      error: 'Stock quantities changed since you started editing. Refresh and try again.',
      currentStockBySize: currentMap,
    })
  }

  const updateInventory = database.transaction(() => {
    const updateStock = database.prepare(`
      INSERT INTO product_inventory (product_id, size, quantity, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(product_id, size) DO UPDATE SET quantity = excluded.quantity, updated_at = CURRENT_TIMESTAMP
    `)
    for (const size of sizes) updateStock.run(productId, size, stockBySize[size])
    database.prepare('UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(productId)
    const diff = Object.fromEntries(
      sizes
        .map((size) => [size, stockBySize[size] - (expectedStockBySize[size] ?? 0)])
        // eslint-disable-next-line no-unused-vars
        .filter(([_size, delta]) => delta !== 0),
    )
    recordAdminAudit(request, 'stock_adjusted', 'product', productId, { adjustment: diff, from: expectedStockBySize, to: stockBySize })
    return database.prepare('SELECT * FROM products WHERE id = ?').get(productId)
  })
  response.json({ product: presentProduct(updateInventory()) })
})

app.get('/api/admin/articles', requireAdmin, (_request, response) => {
  const articles = database.prepare(`
    SELECT id, category, title, image, alt, excerpt, body, status,
      created_at AS createdAt, updated_at AS updatedAt
    FROM articles ORDER BY updated_at DESC, id DESC
  `).all()
  response.json({ articles })
})

app.post('/api/admin/articles', requireAdmin, (request, response) => {
  const result = validateArticle(request.body)
  if (result.error) return response.status(400).json({ error: result.error })
  const article = result.value
  const insert = database.prepare(`
    INSERT INTO articles (category, title, image, alt, excerpt, body, status)
    VALUES (@category, @title, @image, @alt, @excerpt, @body, @status)
  `).run(article)
  const created = database.prepare('SELECT id, category, title, image, alt, excerpt, body, status FROM articles WHERE id = ?').get(insert.lastInsertRowid)
  recordAdminAudit(request, 'created', 'article', created.id)
  response.status(201).json({ article: created })
})

app.patch('/api/admin/articles/:id', requireAdmin, (request, response) => {
  const articleId = Number(request.params.id)
  if (!database.prepare('SELECT id FROM articles WHERE id = ?').get(articleId)) return response.status(404).json({ error: 'Article not found.' })
  const result = validateArticle(request.body)
  if (result.error) return response.status(400).json({ error: result.error })
  database.prepare(`
    UPDATE articles SET category = @category, title = @title, image = @image, alt = @alt,
      excerpt = @excerpt, body = @body, status = @status, updated_at = CURRENT_TIMESTAMP WHERE id = @id
  `).run({ ...result.value, id: articleId })
  recordAdminAudit(request, 'updated', 'article', articleId, { status: result.value.status })
  response.json({ article: database.prepare('SELECT id, category, title, image, alt, excerpt, body, status FROM articles WHERE id = ?').get(articleId) })
})

app.delete('/api/admin/articles/:id', requireAdmin, (request, response) => {
  const articleId = Number(request.params.id)
  const article = database.prepare('SELECT id, title FROM articles WHERE id = ?').get(articleId)
  if (!article) return response.status(404).json({ error: 'Article not found.' })
  database.transaction(() => {
    database.prepare('DELETE FROM articles WHERE id = ?').run(articleId)
    database.prepare('INSERT OR IGNORE INTO cms_deleted_entities (entity_type, entity_id) VALUES (?, ?)').run('article', String(articleId))
    const seedIndex = seedArticles.findIndex((seed) => seed.title === article.title)
    if (seedIndex >= 0) {
      database.prepare('INSERT OR IGNORE INTO cms_deleted_entities (entity_type, entity_id) VALUES (?, ?)')
        .run('article_seed', String(seedIndex))
    }
    recordAdminAudit(request, 'deleted', 'article', articleId, { title: article.title })
  })()
  response.json({ success: true })
})

app.get('/api/admin/orders', requireAdmin, (_request, response) => {
  const getOrderItems = database.prepare(`
    SELECT order_items.product_id AS productId, order_items.product_name AS name,
      order_items.unit_price AS unitPrice, order_items.size, order_items.quantity,
      COALESCE(products.weight_grams, 0) AS weightGrams
    FROM order_items LEFT JOIN products ON products.id = order_items.product_id
    WHERE order_items.order_id = ? ORDER BY order_items.id
  `)
  const orders = database.prepare(`
    SELECT orders.id, orders.order_number AS orderNumber, orders.subtotal, orders.shipping, orders.total,
      orders.currency_code AS currencyCode,
      orders.shipping_method AS shippingMethod, orders.shipping_address AS shippingAddress,
      orders.shipping_carrier AS shippingCarrier, orders.shipping_service AS shippingService,
      orders.courier_code AS courierCode, orders.shipping_estimate AS shippingEstimate,
      orders.tracking_number AS trackingNumber, orders.tracking_url AS trackingUrl,
      orders.tracking_id AS trackingId, orders.shipping_status AS shippingStatus,
      orders.shipping_status_updated_at AS shippingStatusUpdatedAt,
      orders.shipping_last_checked_at AS shippingLastCheckedAt,
      orders.delivered_email_sent_at AS deliveredEmailSentAt,
      orders.shipment_email_sent_at AS shipmentEmailSentAt,
      orders.shipping_error AS shippingError,
      orders.payment_method AS paymentMethod, orders.payment_status AS paymentStatus,
      orders.refund_status AS refundStatus, orders.fulfillment_status AS fulfillmentStatus,
      orders.tracking_id AS trackingId,
      orders.created_at AS createdAt, users.name AS customerName, users.email AS customerEmail,
      (SELECT COUNT(*) FROM order_items WHERE order_items.order_id = orders.id) AS itemCount
    FROM orders LEFT JOIN users ON users.id = orders.user_id ORDER BY orders.created_at DESC
  `).all().map((order) => {
    const shippingAddress = JSON.parse(order.shippingAddress)
    return {
      ...order,
      customerName: order.customerName || shippingAddress.name,
      customerEmail: order.customerEmail || shippingAddress.email,
      shippingAddress,
      items: getOrderItems.all(order.id),
      trackingEvents: getTrackingEvents(order.id),
      canCancelPaid: canCancelPaidOrder(order),
    }
  })
  response.json({ orders })
})

app.post('/api/admin/orders/:id/tracking/refresh', requireAdmin, asyncRoute(async (request, response) => {
  const orderId = Number(request.params.id)
  if (!Number.isSafeInteger(orderId) || orderId < 1) return response.status(404).json({ error: 'Order not found.' })
  const order = database.prepare(`
    SELECT id, order_number AS orderNumber, tracking_number AS waybill,
      courier_code AS courierCode, shipping_rate_id AS shippingRateId,
      shipping_carrier AS shippingCarrier
    FROM orders WHERE id = ?
  `).get(orderId)
  if (!order) return response.status(404).json({ error: 'Order not found.' })
  if (!order.waybill) return response.status(409).json({ error: 'Simpan nomor resi sebelum memperbarui pelacakan.' })

  const result = await refreshOrderTracking(order)
  const latestOrder = getOrderForTracking(order.orderNumber)
  recordAdminAudit(request, 'shipping_tracking_refreshed', 'order', orderId, {
    provider: 'biteship',
    success: result.success,
    insertedEvents: result.inserted,
    ...(result.error ? {
      endpoint: result.error.endpoint || null,
      httpStatus: result.error.httpStatus ?? result.error.status ?? null,
    } : {}),
  })
  response.json({
    tracking: getTrackingResponse(latestOrder, !result.success),
    refreshed: result.success,
    error: result.error?.message || null,
    shippingLastCheckedAt: latestOrder.shippingLastCheckedAt,
    shippingError: latestOrder.shippingError,
  })
}))

app.post('/api/admin/orders/expire-reservations', requireAdmin, (request, response) => {
  const cancelledCount = expirePendingOrderReservations({ actorEmail: request.user.email })
  response.json({ cancelledCount })
})

app.post('/api/admin/orders/:id/shipment/retry', requireAdmin, asyncRoute(async (request, response) => {
  const orderId = Number(request.params.id)
  const existing = database.prepare(`
    SELECT id, order_number AS orderNumber, payment_status AS paymentStatus,
      shipping_carrier AS shippingCarrier, tracking_number AS trackingNumber,
      tracking_url AS trackingUrl, tracking_id AS trackingId,
      shipment_email_sent_at AS shipmentEmailSentAt,
      shipping_error AS shippingError
    FROM orders WHERE id = ?
  `).get(orderId)
  if (!existing) return response.status(404).json({ error: 'Order not found.' })
  if (existing.trackingNumber) {
    return response.json({ success: true, alreadyExists: true, shipment: existing })
  }
  if (existing.paymentStatus !== 'paid') {
    return response.status(409).json({ error: 'Only paid orders without a tracking number can create a shipment.' })
  }
  if (shippingProvider !== 'biteship') {
    return response.status(503).json({ error: 'Automatic shipment creation is not configured.' })
  }

  const bookingStartedAt = Date.now()
  const booking = database.prepare(`
    UPDATE orders SET shipping_booking_started_at = ?, shipping_error = NULL
    WHERE id = ? AND payment_status = 'paid' AND tracking_number IS NULL
      AND (shipping_booking_started_at IS NULL OR shipping_booking_started_at <= ?)
  `).run(bookingStartedAt, orderId, bookingStartedAt - 10 * 60 * 1000)
  if (!booking.changes) {
    return response.status(409).json({ error: 'Shipment creation is already in progress or the order changed.' })
  }

  try {
    const shipmentOrder = database.prepare(`
      SELECT order_number AS orderNumber, shipping_address AS shippingAddress,
        shipping_rate_id AS shippingRateId, courier_code AS courierCode
      FROM orders WHERE id = ?
    `).get(orderId)
    const items = database.prepare(`
      SELECT order_items.product_id AS id, order_items.product_name AS name,
        order_items.unit_price AS value, order_items.quantity,
        products.description, products.weight_grams AS weightGrams,
        products.length_cm AS lengthCm, products.width_cm AS widthCm,
        products.height_cm AS heightCm
      FROM order_items JOIN products ON products.id = order_items.product_id
      WHERE order_items.order_id = ? ORDER BY order_items.id
    `).all(orderId)
    const shipment = await createShipment({
      ...shipmentOrder,
      address: JSON.parse(shipmentOrder.shippingAddress),
      items,
    }, { config: shippingConfig })
    const saved = database.prepare(`
      UPDATE orders
      SET shipping_carrier = ?, courier_code = ?, tracking_number = ?, tracking_url = ?, tracking_id = ?,
        shipping_booking_started_at = NULL, shipping_error = NULL
      WHERE id = ? AND payment_status = 'paid' AND tracking_number IS NULL
    `).run(
      shipment.carrier,
      shipment.courierCode || shipmentOrder.courierCode || getCourierCode(shipmentOrder.shippingRateId) || null,
      shipment.trackingNumber,
      shipment.trackingUrl,
      shipment.trackingId,
      orderId,
    )
    if (!saved.changes) {
      const currentShipment = database.prepare(`
        SELECT shipping_carrier AS shippingCarrier, tracking_number AS trackingNumber,
          tracking_url AS trackingUrl, tracking_id AS trackingId,
          shipment_email_sent_at AS shipmentEmailSentAt, shipping_error AS shippingError
        FROM orders WHERE id = ?
      `).get(orderId)
      return response.json({ success: true, alreadyExists: true, shipment: currentShipment })
    }
    recordAdminAudit(request, 'shipment_created', 'order', orderId, {
      provider: 'biteship',
      carrier: shipment.carrier,
      trackingNumber: shipment.trackingNumber,
    })
    await sendShipmentEmail(orderId)
    const createdShipment = database.prepare(`
      SELECT shipping_carrier AS shippingCarrier, tracking_number AS trackingNumber,
        tracking_url AS trackingUrl, tracking_id AS trackingId,
        shipment_email_sent_at AS shipmentEmailSentAt, shipping_error AS shippingError
      FROM orders WHERE id = ?
    `).get(orderId)
    return response.json({ success: true, alreadyExists: false, shipment: createdShipment })
  } catch (error) {
    const safeError = getSafeShipmentError(error)
    database.prepare(`
      UPDATE orders SET shipping_booking_started_at = NULL, shipping_error = ?
      WHERE id = ? AND tracking_number IS NULL
    `).run(safeError, orderId)
    recordAdminAudit(request, 'shipment_creation_failed', 'order', orderId, {
      provider: 'biteship',
      error: safeError,
    })
    const status = [400, 503].includes(error.status) ? error.status : 502
    return response.status(status).json({ error: safeError })
  }
}))

app.post('/api/admin/orders/:id/shipment/resend-email', requireAdmin, asyncRoute(async (request, response) => {
  const orderId = Number(request.params.id)
  const order = database.prepare(`
    SELECT tracking_number AS trackingNumber,
      shipment_email_sent_at AS shipmentEmailSentAt
    FROM orders WHERE id = ?
  `).get(orderId)
  if (!order) return response.status(404).json({ error: 'Order not found.' })
  if (!order.trackingNumber) return response.status(409).json({ error: 'Create a shipment before sending its email.' })
  if (order.shipmentEmailSentAt) {
    return response.status(409).json({ error: 'The shipment email has already been sent.' })
  }
  if (!await sendShipmentEmail(orderId)) {
    return response.status(502).json({ error: 'Unable to send the shipment email. Try again later.' })
  }
  const { shipmentEmailSentAt } = database.prepare(`
    SELECT shipment_email_sent_at AS shipmentEmailSentAt FROM orders WHERE id = ?
  `).get(orderId)
  response.json({ success: true, shipmentEmailSentAt })
}))

app.post('/api/admin/orders/:id/cancel', requireAdmin, (request, response) => {
  const orderId = Number(request.params.id)
  const order = database.prepare(`
    SELECT payment_status AS paymentStatus, fulfillment_status AS fulfillmentStatus
    FROM orders WHERE id = ?
  `).get(orderId)
  if (!order) return response.status(404).json({ error: 'Order not found.' })
  if (order.paymentStatus === 'paid') {
    return response.status(409).json({ error: 'Refunds for paid orders must be processed manually in Midtrans.' })
  }
  if (!['pending', 'sandbox_pending'].includes(order.paymentStatus) || order.fulfillmentStatus !== 'processing') {
    return response.status(409).json({ error: 'Only unpaid orders with an active stock reservation can be cancelled.' })
  }

  const cancelled = database.transaction(() => {
    const result = database.prepare(`
      UPDATE orders SET payment_status = 'cancelled', fulfillment_status = 'cancelled'
      WHERE id = ? AND payment_status IN ('pending', 'sandbox_pending')
        AND fulfillment_status = 'processing'
    `).run(orderId)
    if (!result.changes) return false
    const restoredItems = restoreReservedOrderStock(orderId)
    recordAdminAudit(request, 'cancelled', 'order', orderId, {
      reason: 'admin_cancelled',
      restoredItems,
    })
    return true
  })()
  if (!cancelled) return response.status(409).json({ error: 'The order was already processed or cancelled.' })
  response.json({ success: true, paymentStatus: 'cancelled', fulfillmentStatus: 'cancelled' })
})

app.post('/api/admin/orders/:id/cancel-paid', requireAdmin, asyncRoute(async (request, response) => {
  const reason = typeof request.body.reason === 'string' ? request.body.reason.trim() : ''
  if (reason.length < 5 || reason.length > 200) {
    return response.status(400).json({ error: 'Alasan pembatalan wajib diisi, 5 sampai 200 karakter.' })
  }
  if (/@|(?:\+?62|0)\s?[\d\s().-]{8,}|\b(alamat|address|jalan|jl\.?|street|road)\b/i.test(reason)) {
    return response.status(400).json({ error: 'Jangan sertakan email, alamat, atau nomor telepon dalam alasan pembatalan.' })
  }
  const orderId = Number(request.params.id)
  if (!Number.isSafeInteger(orderId) || orderId < 1) return response.status(404).json({ error: 'Order not found.' })
  const order = database.prepare(`
    SELECT id, order_number AS orderNumber, payment_status AS paymentStatus,
      fulfillment_status AS fulfillmentStatus, shipping_status AS shippingStatus,
      tracking_number AS trackingNumber, tracking_id AS trackingId,
      refund_status AS refundStatus
    FROM orders WHERE id = ?
  `).get(orderId)
  if (!order) return response.status(404).json({ error: 'Order not found.' })
  if (!canCancelPaidOrder(order)) {
    return response.status(409).json({
      error: 'Pesanan hanya dapat dibatalkan sebelum dikirim dan jika resi aktif dapat dibatalkan.',
    })
  }
  if (paidCancellationsInProgress.has(orderId)) {
    return response.status(409).json({ error: 'Pembatalan pesanan sedang diproses.' })
  }

  paidCancellationsInProgress.add(orderId)
  try {
    if (order.trackingNumber && shippingProvider === 'biteship') {
      try {
        await cancelBiteshipOrder(order.trackingId, reason, { config: shippingConfig })
      } catch (error) {
        console.error('Biteship shipment cancellation failed.', {
          orderId,
          httpStatus: error.httpStatus ?? error.status ?? null,
        })
        return response.status(502).json({
          error: error.message || 'Resi Biteship belum berhasil dibatalkan. Status pesanan di toko tidak berubah.',
        })
      }
    }

    const restoredItems = database.transaction(() => {
      const updated = database.prepare(`
        UPDATE orders SET fulfillment_status = 'cancelled', refund_status = 'pending_manual'
        WHERE id = ? AND payment_status = 'paid'
          AND fulfillment_status IN ('processing', 'packed')
          AND (shipping_status IS NULL OR shipping_status NOT IN ('picked_up', 'in_transit', 'delivered', 'returned'))
          AND refund_status IS NULL
      `).run(orderId)
      if (!updated.changes) return null
      const count = restoreReservedOrderStock(orderId)
      recordAdminAudit(request, 'order_cancelled_paid', 'order', orderId, {
        reason,
        orderNumber: order.orderNumber,
      })
      return count
    })()
    if (restoredItems === null) {
      return response.status(409).json({ error: 'Pesanan sudah berubah atau sudah dibatalkan.' })
    }
    response.json({
      success: true,
      paymentStatus: 'paid',
      fulfillmentStatus: 'cancelled',
      refundStatus: 'pending_manual',
      restoredItems,
    })
  } finally {
    paidCancellationsInProgress.delete(orderId)
  }
}))

app.patch('/api/admin/orders/:id/shipment', requireAdmin, asyncRoute(async (request, response) => {
  for (const field of ['carrier', 'trackingNumber', 'trackingUrl']) {
    if (request.body[field] !== undefined && typeof request.body[field] !== 'string') {
      return response.status(400).json({ error: 'Enter shipment details as text.' })
    }
  }
  const orderId = Number(request.params.id)
  if (paidCancellationsInProgress.has(orderId)) {
    return response.status(409).json({ error: 'Pembatalan pesanan sedang diproses.' })
  }
  const existing = database.prepare(`
    SELECT fulfillment_status AS fulfillmentStatus, shipping_rate_id AS shippingRateId,
      courier_code AS courierCode, tracking_number AS trackingNumber
    FROM orders WHERE id = ?
  `).get(orderId)
  if (!existing) return response.status(404).json({ error: 'Order not found.' })
  if (existing.fulfillmentStatus === 'cancelled') return response.status(409).json({ error: 'Shipment details cannot be changed on a cancelled order.' })

  const carrier = typeof request.body.carrier === 'string' ? request.body.carrier.trim() : ''
  const trackingNumber = typeof request.body.trackingNumber === 'string' ? request.body.trackingNumber.trim() : ''
  const trackingUrl = typeof request.body.trackingUrl === 'string' ? request.body.trackingUrl.trim() : ''
  const isEmpty = !carrier && !trackingNumber && !trackingUrl
  if (!isEmpty && (!carrier || carrier.length > 80 || !trackingNumber || trackingNumber.length > 120
    || !isSecureTrackingUrl(trackingUrl))) {
    return response.status(400).json({ error: 'Enter a carrier, tracking number, and valid HTTPS tracking URL.' })
  }
  if ((existing.fulfillmentStatus === 'shipped' || existing.fulfillmentStatus === 'delivered') && isEmpty) {
    return response.status(400).json({ error: 'Tracking details cannot be cleared after shipment.' })
  }

  const courierCode = isEmpty
    ? null
    : getCourierCode(carrier) || existing.courierCode || getCourierCode(existing.shippingRateId) || null
  const trackingChanged = existing.trackingNumber !== (trackingNumber || null)
    || existing.courierCode !== courierCode
  database.transaction(() => {
    database.prepare(`
      UPDATE orders SET shipping_carrier = ?, courier_code = ?, tracking_number = ?, tracking_url = ?,
        tracking_id = CASE WHEN ? THEN NULL ELSE tracking_id END,
        shipping_status = CASE WHEN ? THEN NULL ELSE shipping_status END,
        shipping_status_updated_at = CASE WHEN ? THEN NULL ELSE shipping_status_updated_at END,
        shipping_last_checked_at = CASE WHEN ? THEN NULL ELSE shipping_last_checked_at END,
        delivered_email_sent_at = CASE WHEN ? THEN NULL ELSE delivered_email_sent_at END,
        shipment_email_sent_at = CASE WHEN ? THEN NULL ELSE shipment_email_sent_at END,
        shipping_error = NULL
      WHERE id = ?
    `).run(
      carrier || null,
      courierCode,
      trackingNumber || null,
      trackingUrl || null,
      trackingChanged ? 1 : 0,
      trackingChanged ? 1 : 0,
      trackingChanged ? 1 : 0,
      trackingChanged ? 1 : 0,
      trackingChanged ? 1 : 0,
      trackingChanged ? 1 : 0,
      orderId,
    )
    if (trackingChanged) {
      database.prepare('DELETE FROM shipment_tracking_events WHERE order_id = ?').run(orderId)
    }
    recordAdminAudit(request, 'shipment_tracking_updated', 'order', orderId, {
      carrier: carrier || null,
      trackingNumber: trackingNumber || null,
    })
  })()
  if (!isEmpty) await sendShipmentEmail(orderId)
  const savedShipment = database.prepare(`
    SELECT shipping_carrier AS shippingCarrier, tracking_number AS trackingNumber,
      tracking_url AS trackingUrl, tracking_id AS trackingId,
      shipping_status AS shippingStatus, shipping_status_updated_at AS shippingStatusUpdatedAt,
      shipment_email_sent_at AS shipmentEmailSentAt, shipping_error AS shippingError
    FROM orders WHERE id = ?
  `).get(orderId)
  response.json({ success: true, ...savedShipment })
}))

app.patch('/api/admin/orders/:id', requireAdmin, (request, response) => {
  const { fulfillmentStatus } = request.body
  if (typeof fulfillmentStatus !== 'string') return response.status(400).json({ error: 'Choose a valid fulfillment status.' })
  if (fulfillmentStatus === 'cancelled') {
    return response.status(409).json({ error: 'Use the unpaid order cancellation action. Refunds for paid orders must be processed manually in Midtrans.' })
  }
  const transitions = {
    processing: ['packed'],
    packed: ['shipped'],
    shipped: ['delivered'],
    delivered: [],
    cancelled: [],
  }
  const orderId = Number(request.params.id)
  if (paidCancellationsInProgress.has(orderId)) {
    return response.status(409).json({ error: 'Pembatalan pesanan sedang diproses.' })
  }
  const previous = database.prepare(`
    SELECT fulfillment_status AS fulfillmentStatus, tracking_number AS trackingNumber, tracking_url AS trackingUrl
    FROM orders WHERE id = ?
  `).get(orderId)
  if (!previous) return response.status(404).json({ error: 'Order not found.' })
  if (fulfillmentStatus === previous.fulfillmentStatus) return response.json({ success: true })
  if (!Object.hasOwn(transitions, previous.fulfillmentStatus) || !transitions[previous.fulfillmentStatus].includes(fulfillmentStatus)) {
    return response.status(400).json({ error: `Cannot move an order from ${previous.fulfillmentStatus} to ${fulfillmentStatus}.` })
  }
  if (fulfillmentStatus === 'shipped' && (!previous.trackingNumber || !previous.trackingUrl)) {
    return response.status(400).json({ error: 'Save shipment tracking details before marking the order as shipped.' })
  }
  database.transaction(() => {
    database.prepare('UPDATE orders SET fulfillment_status = ? WHERE id = ?').run(fulfillmentStatus, orderId)
    recordAdminAudit(request, 'status_changed', 'order', orderId, { from: previous.fulfillmentStatus, to: fulfillmentStatus })
  })()
  response.json({ success: true })
})

try {
  expirePendingOrderReservations()
  const reservationExpirySweep = setInterval(() => {
    try {
      expirePendingOrderReservations()
    } catch (error) {
      console.error('Reservation expiry sweep failed:', error)
    }
  }, 60_000)
  reservationExpirySweep.unref()
} catch (error) {
  console.error('Initial reservation expiry sweep failed:', error)
}

if (shippingProvider === 'biteship') {
  let shipmentTrackingSweepInProgress = false
  const runShipmentTrackingSweep = async () => {
    if (shipmentTrackingSweepInProgress) return
    shipmentTrackingSweepInProgress = true
    try {
      await refreshPendingShipmentStatuses(database, {
        config: shippingConfig,
        intervalMinutes: shippingTrackingIntervalMinutes,
        limit: 20,
        onStatusChange: (order, previousStatus, status) => {
          recordSystemAudit('system', 'shipping_status_changed', 'order', order.id, {
            from: previousStatus,
            to: status,
          })
        },
        onDelivered: (order) => sendDeliveredEmail(order.id),
        onError: (order, error) => {
          const reason = error.status === 503 ? 'not_configured' : 'provider_error'
          recordSystemAudit('system', 'shipping_tracking_failed', 'order', order.id, { reason })
          console.error('Biteship tracking request failed.', {
            orderId: order.id,
            endpoint: error.endpoint || 'tracking configuration',
            httpStatus: error.httpStatus ?? error.status ?? null,
          })
        },
      })
    } catch {
      console.error('Shipment tracking sweep failed.')
    } finally {
      shipmentTrackingSweepInProgress = false
    }
  }
  const shipmentTrackingSweep = setInterval(() => {
    void runShipmentTrackingSweep()
  }, shippingTrackingIntervalMinutes * 60 * 1000)
  shipmentTrackingSweep.unref()
}

app.use('/api', (request, response) => response.status(404).json({ error: 'Not found.' }))

app.use((error, _request, response, next) => {
  if (response.headersSent) return next(error)
  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Each image must be 8 MB or smaller.'
      : 'Upload up to 5 images at a time.'
    return response.status(400).json(production
      ? { error: message, code: error.code || 'UPLOAD_ERROR' }
      : { error: message })
  }
  if (production) {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500
    if (status >= 500) console.error(error)
    const code = error.type === 'entity.too.large' || status === 413
      ? 'PAYLOAD_TOO_LARGE'
      : status === 400 ? 'BAD_REQUEST'
        : status === 409 ? 'CONFLICT'
          : status === 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_REJECTED'
    const message = status === 413
      ? 'Request body is too large.'
      : status === 400 ? 'Request could not be processed.'
        : status === 409 ? 'The request conflicts with the current state.'
          : status === 500 ? 'Something went wrong. Please try again.'
            : 'Request could not be completed.'
    return response.status(status).json({ error: message, code })
  }
  if (error.status === 400) return response.status(400).json({ error: error.message })
  if (error.status === 409) return response.status(409).json({ error: error.message })
  console.error(error)
  response.status(500).json({ error: 'Something went wrong. Please try again.' })
})

const port = Number(process.env.API_PORT || 3001)
app.listen(port, () => console.log(`AUREVÉ API listening on http://localhost:${port}`))