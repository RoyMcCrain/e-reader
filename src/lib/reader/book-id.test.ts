import { createHash } from 'node:crypto'

import { describe, expect, test } from 'vite-plus/test'

import { rememberBookId } from './book-id'
import { hashBook } from './positions'

describe('book IDs', () => {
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
