const defaultAdminPasswords = new Set([
  'aurevedemo2026!',
  'password',
  'changeme',
  'replace-with-a-long-random-password',
])

function isConfiguredEmail(value) {
  if (typeof value !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return false
  if (/change_me|your-domain|replace-with/i.test(value)) return false
  const domain = value.split('@')[1].toLowerCase()
  return domain !== 'example.com' && !domain.endsWith('.example.com') && !domain.endsWith('.local')
}

function isHttpsUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
      && !url.hostname.toLowerCase().includes('change_me')
      && url.hostname !== 'example.com'
      && !url.hostname.endsWith('.example.com')
      && !url.hostname.endsWith('.local')
  } catch {
    return false
  }
}

export function getProductionConfigErrors(env) {
  if (env.NODE_ENV !== 'production') return []

  const invalidVariables = []
  const addIf = (condition, variable) => {
    if (condition) invalidVariables.push(variable)
  }

  addIf(!isHttpsUrl(env.APP_BASE_URL), 'APP_BASE_URL')
  addIf(!isConfiguredEmail(env.ADMIN_EMAIL), 'ADMIN_EMAIL')
  const adminPassword = typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD : ''
  addIf(
    adminPassword.trim().length < 12
      || Buffer.byteLength(adminPassword, 'utf8') > 72
      || defaultAdminPasswords.has(adminPassword.toLowerCase())
      || /change_me|replace-with|demo/i.test(adminPassword),
    'ADMIN_PASSWORD',
  )

  addIf(typeof env.SMTP_HOST !== 'string' || !env.SMTP_HOST.trim()
    || /change_me|example\.com|\.local/i.test(env.SMTP_HOST), 'SMTP_HOST')
  addIf(typeof env.SMTP_USER !== 'string' || !env.SMTP_USER.trim(), 'SMTP_USER')
  addIf(typeof env.SMTP_PASSWORD !== 'string' || !env.SMTP_PASSWORD.trim(), 'SMTP_PASSWORD')
  addIf(typeof env.MAIL_FROM !== 'string' || !env.MAIL_FROM.trim()
    || /example\.com|\.local|change_me|your-domain|replace-with/i.test(env.MAIL_FROM), 'MAIL_FROM')
  const smtpPort = Number(env.SMTP_PORT || 587)
  addIf(!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535, 'SMTP_PORT')

  const midtransIsProduction = env.MIDTRANS_IS_PRODUCTION === 'true'
  const midtransServerKey = typeof env.MIDTRANS_SERVER_KEY === 'string' ? env.MIDTRANS_SERVER_KEY.trim() : ''
  addIf(midtransServerKey && (midtransIsProduction === midtransServerKey.startsWith('SB-')), 'MIDTRANS_SERVER_KEY')

  addIf(env.SHIPPING_PROVIDER?.trim().toLowerCase() === 'biteship'
    && (typeof env.SHIPPING_API_KEY !== 'string' || !env.SHIPPING_API_KEY.trim()), 'SHIPPING_API_KEY')

  return [...new Set(invalidVariables)]
}

export function assertProductionConfig(env) {
  const invalidVariables = getProductionConfigErrors(env)
  if (invalidVariables.length) {
    throw new Error(`Invalid production configuration: ${invalidVariables.join(', ')}.`)
  }
}
