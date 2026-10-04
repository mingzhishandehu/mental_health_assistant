import test from 'node:test'
import assert from 'node:assert/strict'
import { validateJwtSecret } from '../src/config.js'

test('rejects missing, default, and short JWT secrets', () => {
  assert.throws(() => validateJwtSecret(undefined))
  assert.throws(() => validateJwtSecret('change-this-jwt-secret-in-production'))
  assert.throws(() => validateJwtSecret('too-short'))
})

test('accepts a random secret with sufficient length', () => {
  const secret = '0123456789abcdef0123456789abcdef'
  assert.equal(validateJwtSecret(secret), secret)
})
