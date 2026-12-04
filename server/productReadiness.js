function getValue(product, camelCase, snakeCase = camelCase) {
  return product?.[camelCase] ?? product?.[snakeCase]
}

export function getProductReadiness(product) {
  const missingFields = []
  const name = getValue(product, 'name')
  const price = Number(getValue(product, 'price'))
  const category = getValue(product, 'category')
  const description = getValue(product, 'description')
  const weight = Number(getValue(product, 'weightGrams', 'weight_grams'))
  const length = Number(getValue(product, 'lengthCm', 'length_cm'))
  const width = Number(getValue(product, 'widthCm', 'width_cm'))
  const height = Number(getValue(product, 'heightCm', 'height_cm'))
  const stockBySize = product?.stockBySize
  const hasStock = Number(product?.hasStock) > 0
    || (stockBySize && typeof stockBySize === 'object'
      && Object.values(stockBySize).some((quantity) => Number(quantity) > 0))

  if (typeof name !== 'string' || !name.trim()) missingFields.push('name')
  if (!Number.isFinite(price) || price <= 0) missingFields.push('price')
  if (typeof category !== 'string' || !category.trim()) missingFields.push('category')
  if (typeof description !== 'string' || !description.trim()) missingFields.push('description')
  if (!Number.isFinite(weight) || weight <= 0) missingFields.push('weight_grams')
  if (!Number.isFinite(length) || length <= 0) missingFields.push('length_cm')
  if (!Number.isFinite(width) || width <= 0) missingFields.push('width_cm')
  if (!Number.isFinite(height) || height <= 0) missingFields.push('height_cm')
  if (!hasStock) missingFields.push('stock')

  return missingFields
}
