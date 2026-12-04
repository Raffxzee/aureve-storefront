import { basename } from 'node:path'
import { rm } from 'node:fs/promises'

export default async function globalTeardown(config) {
  const testDataDirectory = config.metadata?.testDataDirectory
  if (testDataDirectory && basename(testDataDirectory).startsWith('aureve-storefront-e2e-')) {
    await rm(testDataDirectory, { recursive: true, force: true })
  }
}
