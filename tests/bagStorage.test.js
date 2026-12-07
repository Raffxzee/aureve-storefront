import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BAG_STORAGE_KEY,
  parseStoredBag,
  readStoredBag,
  reconcileStoredBag,
  writeStoredBag,
} from '../src/bagStorage.js'

const products = [
  {
    id: 1,
    name: 'Test coat',
    price: 1000,
    isActive: true,
    sizes: ['S', 'M', 'L'],
    stockBySize: { S: 'available', M: 'low', L: 'out' },
  },
  {
    id: 2,
    name: 'Hidden coat',
    price: 1000,
    isActive: false,
    sizes: ['M'],
    stockBySize: { M: 'available' },
  },
  {
    id: 3,
    name: 'Incomplete coat',
    price: 1000,
    isActive: true,
    missingFields: ['description'],
    sizes: ['M'],
    stockBySize: { M: 'available' },
  },
]

test('bag storage reloads only item identifiers and reconciles against current products', () => {
  const values = new Map()
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
  const bag = [
    { id: 1, size: 'S', quantity: 1, name: 'Old name', price: 10, email: 'private@example.test' },
    { id: 2, size: 'M', quantity: 1 },
    { id: 3, size: 'M', quantity: 1 },
    { id: 1, size: 'L', quantity: 1 },
  ]

  assert.equal(writeStoredBag(bag, () => storage), true)
  assert.deepEqual(JSON.parse(values.get(BAG_STORAGE_KEY)), [
    { id: 1, size: 'S', quantity: 1 },
    { id: 2, size: 'M', quantity: 1 },
    { id: 3, size: 'M', quantity: 1 },
    { id: 1, size: 'L', quantity: 1 },
  ])
  assert.equal(values.get(BAG_STORAGE_KEY).includes('private@example.test'), false)

  const reloaded = readStoredBag(() => storage)
  assert.deepEqual(reloaded.items, [
    { id: 1, size: 'S', quantity: 1 },
    { id: 2, size: 'M', quantity: 1 },
    { id: 3, size: 'M', quantity: 1 },
    { id: 1, size: 'L', quantity: 1 },
  ])
  assert.deepEqual(reconcileStoredBag(reloaded.items, products), {
    items: [{ id: 1, name: 'Test coat', price: 1000, size: 'S', quantity: 1 }],
    removedCount: 3,
  })
})

test('stored bag parser rejects malformed items and storage failures safely', () => {
  assert.deepEqual(parseStoredBag('not json'), [])
  assert.deepEqual(parseStoredBag(JSON.stringify([{ id: 0, size: 'M', quantity: 1 }])), [])
  assert.deepEqual(readStoredBag(() => { throw new Error('Storage disabled') }), {
    items: [],
    available: false,
  })
  assert.equal(writeStoredBag([], () => { throw new Error('Storage disabled') }), false)
})
