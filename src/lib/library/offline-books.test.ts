import 'fake-indexeddb/auto'
import { ok } from 'node:assert/strict'
import { createHash } from 'node:crypto'

import { openDB } from 'idb'
import { afterEach, describe, expect, test } from 'vite-plus/test'

import { hashBook } from '#lib/reader/positions'

import {
	listOfflineSaves,
	loadOfflineFile,
	removeOfflineBook,
	saveOfflineBook,
} from './offline-books'

const bookId = (digit: string) => digit.repeat(64)
const epubBook = {
	id: bookId('a'),
	name: '巻1.epub',
	format: 'epub',
	size: 3,
} as const
const zipBook = {
	id: bookId('b'),
	name: '別作品.zip',
	format: 'zip',
	size: 3,
} as const
const bytes = (values: number[]) => new Blob([new Uint8Array(values)])

afterEach(async () => {
	const raw = await openDB('reader-offline-books', 1)
	await raw.clear('books')
	raw.close()
})

describe('offline books', () => {
	test('saves books and lists them newest first', async () => {
		// Arrange
		await saveOfflineBook(epubBook, bytes([1, 2, 3]))
		await new Promise((resolve) => setTimeout(resolve, 5))

		// Act
		await saveOfflineBook(zipBook, bytes([4, 5, 6]))
		const saves = await listOfflineSaves()

		// Assert
		expect(saves.map((save) => save.bookId)).toEqual([zipBook.id, epubBook.id])
		expect(saves[0]).toMatchObject({
			name: zipBook.name,
			format: 'zip',
			size: 3,
		})
	})

	test('round-trips optional book metadata', async () => {
		const metadataBook = {
			...epubBook,
			genre: 'manga' as const,
			series: 'シリーズ',
			author: '作者',
			authors: ['作者', '別の作者'],
		}

		await saveOfflineBook(metadataBook, bytes([1, 2, 3]))

		expect(await listOfflineSaves()).toMatchObject([
			{
				bookId: epubBook.id,
				genre: 'manga',
				series: 'シリーズ',
				author: '作者',
				authors: ['作者', '別の作者'],
			},
		])
	})

	test('drops invalid optional metadata without rejecting a stored save', async () => {
		const raw = await openDB('reader-offline-books', 1)
		await raw.put('books', {
			bookId: bookId('e'),
			name: '保存.epub',
			format: 'epub',
			size: 1,
			blob: bytes([1]),
			savedAt: 1,
			genre: 'unknown',
			series: '',
			author: 42,
			authors: ['作者', ''],
		})
		raw.close()

		const saves = await listOfflineSaves()
		expect(saves).toHaveLength(1)
		expect(saves[0]).toMatchObject({
			bookId: bookId('e'),
			authors: ['作者'],
		})
		expect(saves[0]).not.toHaveProperty('genre')
		expect(saves[0]).not.toHaveProperty('series')
		expect(saves[0]).not.toHaveProperty('author')
	})

	test('loads a saved book as a File with the format MIME type', async () => {
		// Arrange
		await saveOfflineBook(epubBook, bytes([1, 2, 3]))

		// Act
		const file = await loadOfflineFile(epubBook.id)

		// Assert
		ok(file, 'Expected a saved file')
		expect(file.name).toBe(epubBook.name)
		expect(file.type).toBe('application/epub+zip')
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(
			new Uint8Array([1, 2, 3]),
		)
	})

	test('uses the saved catalog ID when loading an offline file', async () => {
		const contents = 'offline bytes'
		const id = bookId('c')
		await saveOfflineBook({ ...epubBook, id }, new Blob([contents]))

		const file = await loadOfflineFile(id)
		ok(file, 'Expected a saved file')

		expect(await hashBook(file)).toBe(id)
		expect(createHash('sha256').update(contents).digest('hex')).not.toBe(id)
	})

	test('returns undefined for a book that was never saved', async () => {
		// Act
		const file = await loadOfflineFile(bookId('f'))

		// Assert
		expect(file).toBeUndefined()
	})

	test('removes a saved book', async () => {
		// Arrange
		await saveOfflineBook(zipBook, bytes([4]))

		// Act
		await removeOfflineBook(zipBook.id)

		// Assert
		expect(await listOfflineSaves()).toEqual([])
		expect(await loadOfflineFile(zipBook.id)).toBeUndefined()
	})

	test('skips malformed rows instead of failing the list', async () => {
		// Arrange
		await saveOfflineBook(epubBook, bytes([1]))
		const raw = await openDB('reader-offline-books', 1)
		await raw.put('books', {
			bookId: bookId('c'),
			name: '',
			format: 'epub',
			size: 1,
			blob: bytes([2]),
			savedAt: 1,
		})
		await raw.put('books', {
			bookId: bookId('d'),
			name: 'bad.pdf',
			format: 'pdf',
			size: 1,
			blob: bytes([3]),
			savedAt: 1,
		})
		raw.close()

		// Act
		const saves = await listOfflineSaves()

		// Assert
		expect(saves.map((save) => save.bookId)).toEqual([epubBook.id])
	})
})
