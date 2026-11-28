import { describe, expect, test } from 'vite-plus/test'

import { findNextBook } from './next-book'
import type { CloudBook } from './types'

const volume = (id: string, name: string, series?: string): CloudBook => ({
	id,
	name,
	format: 'epub',
	size: 1,
	series,
})

describe('findNextBook', () => {
	test('returns the next volume by number even when the input is unsorted', () => {
		const books = [
			volume('c', '星の旅 10.epub', '星の旅'),
			volume('a', '星の旅 2.epub', '星の旅'),
			volume('b', '星の旅 1.epub', '星の旅'),
		]

		expect(findNextBook(books, '星の旅 1.epub')?.id).toBe('a')
		expect(findNextBook(books, '星の旅 2.epub')?.id).toBe('c')
	})

	test('returns undefined for the last volume of the series', () => {
		const books = [
			volume('a', '巻1.epub', '星の旅'),
			volume('b', '巻2.epub', '星の旅'),
		]

		expect(findNextBook(books, '巻2.epub')).toBeUndefined()
	})

	test('returns undefined when the book has no series', () => {
		const books = [volume('a', '単独.epub'), volume('b', '単独2.epub')]

		expect(findNextBook(books, '単独.epub')).toBeUndefined()
	})

	test('returns undefined when no book has the current name', () => {
		const books = [volume('a', '巻1.epub', '星の旅')]

		expect(findNextBook(books, '別の本.epub')).toBeUndefined()
	})

	test('uses the first book with the current name when names repeat', () => {
		const books = [
			volume('c', '巻1.epub', '星の旅'),
			volume('b', '巻2.epub', '星の旅'),
			volume('a', '巻1.epub', '星の旅'),
		]

		expect(findNextBook(books, '巻1.epub')?.id).toBe('b')
	})
})
