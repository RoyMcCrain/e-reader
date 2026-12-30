import { describe, expect, it } from 'vite-plus/test'

import { sameBook } from './cloud-book'
import type { CloudBook } from './types'

const book = (patch: Partial<CloudBook> = {}): CloudBook => ({
	id: 'a'.repeat(64),
	name: '本',
	format: 'epub',
	size: 100,
	uploadedAt: '2026-01-01T00:00:00.000Z',
	hasCover: true,
	...patch,
})

describe('sameBook', () => {
	it('compares the wire fields rather than object key order', () => {
		const first = book()
		const entries = Object.entries(first).reverse()
		const second = Object.fromEntries(entries) as CloudBook
		expect(sameBook(first, second)).toBe(true)
	})

	it('detects field and author-list changes', () => {
		const first = book({ authors: ['甲', '乙'] })
		expect(sameBook(first, book({ name: '別' }))).toBe(false)
		expect(sameBook(first, book({ authors: ['乙', '甲'] }))).toBe(false)
		expect(sameBook(first, book({ authors: ['甲'] }))).toBe(false)
		expect(sameBook(first, book({ authors: ['甲', '乙'] }))).toBe(true)
	})
})
