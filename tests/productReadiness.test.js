import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getProductReadiness } from '../server/productReadiness.js'

const completeProduct = {
  name: 'Wool coat',
  price: 2500000,
  category: 'Outerwear',
  description: 'A considered wool coat.',
  weight_grams: 1200,
  length_cm: 40,
  width_cm: 30,
  height_cm: 12,
  stockBySize: { S: 0, M: 2 },
}

test('complete products with at least one size in stock are ready to display', () => {
  assert.deepEqual(getProductReadiness(completeProduct), [])
})

test('each required product field is reported when missing or not positive', () => {
  const missingCases = [
    ['name', { name: '' }],
    ['price', { price: 0 }],
    ['category', { category: '' }],
    ['description', { description: '' }],
    ['weight_grams', { weight_grams: 0 }],
    ['length_cm', { length_cm: 0 }],
    ['width_cm', { width_cm: 0 }],
    ['height_cm', { height_cm: 0 }],
    ['stock', { stockBySize: { S: 0, M: 0 } }],
  ]

  for (const [field, overrides] of missingCases) {
    assert.deepEqual(
      getProductReadiness({ ...completeProduct, ...overrides }),
      [field],
      `${field} should be reported as missing`,
    )
  }
})
