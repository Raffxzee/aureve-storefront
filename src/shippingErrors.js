const fieldLabels = {
  contactName: 'Nama',
  contactEmail: 'Email',
  contactPhone: 'Telepon',
  address: 'Alamat lengkap',
  district: 'Kecamatan',
  city: 'Kota',
  province: 'Provinsi',
  postalCode: 'Kode pos',
  country: 'Negara',
  productPackage: 'data paket produk',
}

export function getShippingFieldLabel(field) {
  return fieldLabels[field] || field
}

export const checkoutShippingFieldMessages = {
  contactName: 'Nama wajib diisi.',
  contactEmail: 'Email wajib diisi dengan format yang valid.',
  contactPhone: 'Telepon wajib diisi dengan format yang valid.',
  address: 'Alamat lengkap wajib diisi minimal 10 karakter.',
  district: 'Kecamatan wajib diisi.',
  city: 'Kota wajib diisi.',
  province: 'Provinsi wajib diisi.',
  postalCode: 'Kode pos harus terdiri dari 5 digit.',
  country: 'Negara wajib diisi.',
}

export function getCheckoutShippingValidationErrors(form) {
  const errors = {}
  const name = `${form.firstName} ${form.lastName}`.trim()
  const email = form.email.trim()
  const phone = form.phone.trim()
  const address = form.address.trim()
  if (name.length < 2 || name.length > 120) errors.contactName = checkoutShippingFieldMessages.contactName
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.contactEmail = checkoutShippingFieldMessages.contactEmail
  }
  if (phone.length > 32 || !/^\+\d[\d\s().-]{6,30}$/.test(phone)) {
    errors.contactPhone = checkoutShippingFieldMessages.contactPhone
  }
  if (address.length < 10 || address.length > 240) errors.address = checkoutShippingFieldMessages.address
  for (const field of ['district', 'city', 'province']) {
    if (!form[field].trim() || form[field].trim().length > 100) {
      errors[field] = checkoutShippingFieldMessages[field]
    }
  }
  if (!/^\d{5}$/.test(form.postalCode.trim())) errors.postalCode = checkoutShippingFieldMessages.postalCode
  if (form.country.trim() !== 'Indonesia') errors.country = checkoutShippingFieldMessages.country
  return errors
}

export function getShippingRateErrorMessage(error) {
  if (error?.status === 503) return 'Pengiriman belum dikonfigurasi. Hubungi admin.'
  if (error?.status === 400 && Array.isArray(error.data?.missingFields)) {
    const fields = error.data.missingFields.map((field) => fieldLabels[field] || field)
    if (fields.length) return `Lengkapi: ${fields.join(', ')}.`
  }
  if (!error?.status || error.code === 'SHIPPING_TIMEOUT' || error.code === 'SHIPPING_NETWORK_ERROR') {
    return 'Tarif tidak bisa dimuat. Coba lagi.'
  }
  return error.message || 'Penyedia pengiriman gagal memuat tarif.'
}
