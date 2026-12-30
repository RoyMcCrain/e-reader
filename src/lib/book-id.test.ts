import { createHash } from 'node:crypto'

import { describe, expect, test } from 'vite-plus/test'

import { hashBook } from '#lib/reader/positions'

import { rememberBookId, validBookId } from './book-id'

describe('book IDs', () => {
	test('accepts lowercase SHA-256 hex IDs only', () => {
		expect(validBookId('a'.repeat(64))).toBe(true)
		expect(validBookId('A'.repeat(64))).toBe(false)
		expect(validBookId('a'.repeat(63))).toBe(false)
		expect(validBookId(undefined)).toBe(false)
	})

	test('returns the remembered ID without hashing file bytes', async () => {
		const file = new File(['book-bytes'], 'book.epub')
		const id = 'b'.repeat(64)
		rememberBookId(file, id)

		expect(await hashBook(file)).toBe(id)
	})

	test('hashes an unremembered file', async () => {
		const contents = 'book-bytes'
		const file = new File([contents], 'book.epub')
		const expected = createHash('sha256').update(contents).digest('hex')

		expect(await hashBook(file)).toBe(expected)
	})
})
