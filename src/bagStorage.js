export const BAG_STORAGE_KEY = 'aureve_bag_v1'

export function parseStoredBag(serializedBag) {
  if (typeof serializedBag !== 'string') return []
  try {
    const parsedBag = JSON.parse(serializedBag)
    if (!Array.isArray(parsedBag)) return []
    return parsedBag.flatMap((item) => (
      Number.isSafeInteger(item?.id)
      && item.id > 0
      && typeof item.size === 'string'
      && item.size.length > 0
      && Number.isSafeInteger(item.quantity)
      && item.quantity > 0
        ? [{ id: item.id, size: item.size, quantity: item.quantity }]
        : []
    ))
  } catch {
    return []
  }
}

export function readStoredBag(getStorage = () => window.localStorage) {
  try {
    const storage = getStorage()
    return { items: parseStoredBag(storage.getItem(BAG_STORAGE_KEY)), available: true }
  } catch {
    return { items: [], available: false }
  }
}

export function writeStoredBag(items, getStorage = () => window.localStorage) {
  try {
    getStorage().setItem(BAG_STORAGE_KEY, JSON.stringify(items.map(({ id, size, quantity }) => ({
      id,
      size,
      quantity,
    }))))
    return true
  } catch {
    return false
  }
}

export function reconcileStoredBag(items, products) {
  let removedCount = 0
  const reconciledItems = []
  for (const item of items) {
    const product = products.find((candidate) => candidate.id === item.id)
    const isComplete = product
      && (!Array.isArray(product.missingFields) || product.missingFields.length === 0)
    const availability = product?.stockBySize?.[item.size]
    if (
      !product
      || product.isActive !== true
      || !isComplete
      || !Array.isArray(product.sizes)
      || !product.sizes.includes(item.size)
      || !['available', 'low'].includes(availability)
    ) {
      removedCount += 1
      continue
    }
    const availableQuantity = availability === 'low' ? 2 : Number.POSITIVE_INFINITY
    reconciledItems.push({
      id: product.id,
      name: product.name,
      price: product.price,
      size: item.size,
      quantity: Math.min(item.quantity, availableQuantity),
    })
  }
  return { items: reconciledItems, removedCount }
}
