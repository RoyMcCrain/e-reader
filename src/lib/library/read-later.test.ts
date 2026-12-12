import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test'

import { subscribeCatalogDenied } from './catalog-access'
import { saveOfflineBook, removeOfflineBook } from './offline-books'
import {
	fetchMergedReadLater,
	fetchMergedSaves,
	listReadLater,
	listReadLaterState,
	loadReadLaterSources,
	mergeReadLater,
	mergeSavedBooks,
	mergeSavedSeries,
	removeReadLater,
	removeReadLaterSeries,
	saveReadLater,
	saveReadLaterSeries,
} from './read-later'
import type { CloudBook } from './types'

const id = (index: number) => index.toString(16).padStart(64, '0')
const book = (index: number, name = `B${index}.epub`): CloudBook => ({
	id: id(index),
	name,
	format: 'epub',
	size: 10,
})
const seriesBook = (index: number, series: string): CloudBook => ({
	...book(index),
	series,
})
const local = (index: number, savedAt: number, name = `L${index}.epub`) => ({
	bookId: id(index),
	name,
	format: 'epub' as const,
	size: 20,
	savedAt,
})

const originalFetch = globalThis.fetch
const jsonResponse = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	})

beforeEach(async () => {
	for (const index of [1, 2, 3, 4, 5]) await removeOfflineBook(id(index))
})

afterEach(() => {
	globalThis.fetch = originalFetch
})

describe('mergeSavedBooks', () => {
	test('unions server and device saves, prefers the newer savedAt, and sorts newest first', () => {
		const merged = mergeSavedBooks(
			[book(1), book(2)],
			[local(1, 5_000), local(3, 9_000)],
			[
				{ bookId: id(1), savedAt: 8 },
				{ bookId: id(2), savedAt: 7 },
			],
		)

		expect(merged.map((save) => save.bookId)).toEqual([id(3), id(1), id(2)])
		expect(merged[0]).toMatchObject({ savedAt: 9_000, local: true })
		expect(merged[1]).toMatchObject({ savedAt: 8_000, local: true })
		expect(merged[2]).toMatchObject({ savedAt: 7_000, local: false })
	})

	test('prefers book list metadata and drops ids that have no metadata anywhere', () => {
		const merged = mergeSavedBooks(
			[{ ...book(1, 'Cloud.epub'), genre: 'manga' }],
			[local(1, 1_000), local(2, 1_000)],
			[
				{ bookId: id(1), savedAt: 1 },
				{ bookId: id(3), savedAt: 2 },
			],
		)

		expect(merged).toHaveLength(2)
		expect(merged.find((save) => save.bookId === id(1))?.name).toBe(
			'Cloud.epub',
		)
		expect(merged.find((save) => save.bookId === id(1))?.genre).toBe('manga')
		expect(merged.find((save) => save.bookId === id(2))?.genre).toBeUndefined()
		expect(merged.some((save) => save.bookId === id(3))).toBe(false)
	})

	test('treats an undefined remote list as device-only saves', () => {
		const merged = mergeSavedBooks([book(1)], [local(1, 1_000)], undefined)

		expect(merged).toEqual([
			{
				bookId: id(1),
				name: 'B1.epub',
				format: 'epub',
				size: 10,
				savedAt: 1_000,
				local: true,
			},
		])
	})
})

describe('mergeSavedSeries', () => {
	test('attaches current books, drops series without books, and sorts newest first', () => {
		const books = [
			seriesBook(1, 'Saga'),
			seriesBook(2, 'Saga'),
			seriesBook(3, 'Other'),
		]

		const merged = mergeSavedSeries(books, [
			{ series: 'Saga', savedAt: 5 },
			{ series: 'Gone', savedAt: 9 },
			{ series: 'Other', savedAt: 7 },
		])

		expect(merged).toEqual([
			{ series: 'Other', savedAt: 7_000, books: [books[2]] },
			{ series: 'Saga', savedAt: 5_000, books: [books[0], books[1]] },
		])
	})

	test('orders equal savedAt values by natural series order', () => {
		const merged = mergeSavedSeries(
			[seriesBook(1, 'Saga 10'), seriesBook(2, 'Saga 2')],
			[
				{ series: 'Saga 10', savedAt: 4 },
				{ series: 'Saga 2', savedAt: 4 },
			],
		)

		expect(merged.map((item) => item.series)).toEqual(['Saga 2', 'Saga 10'])
	})

	test('matches series names exactly', () => {
		const merged = mergeSavedSeries(
			[seriesBook(1, 'Saga ')],
			[{ series: 'Saga', savedAt: 1 }],
		)

		expect(merged).toEqual([])
	})
})

describe('listReadLaterState', () => {
	test('parses book and series saves and skips malformed series rows', async () => {
		globalThis.fetch = (async () =>
			jsonResponse(200, {
				saves: [{ bookId: id(1), savedAt: 10 }],
				seriesSaves: [
					{ series: 'Saga/Part 1', savedAt: 20 },
					{ series: '', savedAt: 20 },
					{ series: '..', savedAt: 20 },
					{ series: 'bad\u0001', savedAt: 20 },
					{ series: 'x'.repeat(241), savedAt: 20 },
					{ series: 'Ok', savedAt: 0 },
					'not a row',
				],
			})) as typeof fetch

		expect(await listReadLaterState()).toEqual({
			books: [{ bookId: id(1), savedAt: 10 }],
			series: [{ series: 'Saga/Part 1', savedAt: 20 }],
		})
	})

	test('treats a missing seriesSaves list from an older server as empty', async () => {
		globalThis.fetch = (async () =>
			jsonResponse(200, {
				saves: [{ bookId: id(1), savedAt: 10 }],
			})) as typeof fetch

		expect(await listReadLaterState()).toEqual({
			books: [{ bookId: id(1), savedAt: 10 }],
			series: [],
		})
	})

	test('returns undefined for a non-ok response or a malformed body', async () => {
		globalThis.fetch = (async () =>
			jsonResponse(503, { error: 'x' })) as typeof fetch
		expect(await listReadLaterState()).toBeUndefined()

		globalThis.fetch = (async () =>
			jsonResponse(200, { seriesSaves: [] })) as typeof fetch
		expect(await listReadLaterState()).toBeUndefined()
	})

	test('announces catalog denial when access is rejected', async () => {
		let denials = 0
		const stop = subscribeCatalogDenied(() => {
			denials += 1
		})
		globalThis.fetch = (async () =>
			jsonResponse(403, { error: 'denied' })) as typeof fetch

		expect(await listReadLaterState()).toBeUndefined()
		expect(denials).toBe(1)
		stop()
	})
})

describe('listReadLater', () => {
	test('returns parsed server entries and skips malformed rows', async () => {
		globalThis.fetch = (async () =>
			jsonResponse(200, {
				saves: [
					{ bookId: id(1), savedAt: 10 },
					{ bookId: 'bad', savedAt: 10 },
					{ bookId: id(2), savedAt: 0 },
				],
			})) as typeof fetch

		expect(await listReadLater()).toEqual([{ bookId: id(1), savedAt: 10 }])
	})

	test('returns undefined for a non-ok response, a malformed body, or a network failure', async () => {
		globalThis.fetch = (async () =>
			jsonResponse(503, { error: 'x' })) as typeof fetch
		expect(await listReadLater()).toBeUndefined()

		globalThis.fetch = (async () =>
			jsonResponse(200, { nope: 1 })) as typeof fetch
		expect(await listReadLater()).toBeUndefined()

		globalThis.fetch = (async () => {
			throw new TypeError('offline')
		}) as typeof fetch
		expect(await listReadLater()).toBeUndefined()
	})
})

describe('saveReadLater and removeReadLater', () => {
	test('send PUT and DELETE to the item route and throw on a non-ok response', async () => {
		const calls: { url: string; method?: string }[] = []
		globalThis.fetch = (async (
			input: RequestInfo | URL,
			init?: RequestInit,
		) => {
			const url = input instanceof Request ? input.url : input.toString()
			calls.push({ url, method: init?.method })
			if (calls.length === 2) return new Response(null, { status: 500 })
			return jsonResponse(200, { saved: { bookId: id(1), savedAt: 42 } })
		}) as typeof fetch

		expect(await saveReadLater(id(1))).toEqual({ bookId: id(1), savedAt: 42 })
		await expect(removeReadLater(id(1))).rejects.toThrow('HTTP 500')
		expect(calls).toEqual([
			{ url: `/api/read-later/${id(1)}`, method: 'PUT' },
			{ url: `/api/read-later/${id(1)}`, method: 'DELETE' },
		])
	})

	test('announces catalog denial when a write is rejected', async () => {
		let denials = 0
		const stop = subscribeCatalogDenied(() => {
			denials += 1
		})
		globalThis.fetch = (async () =>
			new Response(null, { status: 401 })) as typeof fetch

		await expect(saveReadLater(id(1))).rejects.toThrow('HTTP 401')
		expect(denials).toBe(1)
		stop()
	})
})

describe('saveReadLaterSeries and removeReadLaterSeries', () => {
	test('send PUT and DELETE to the encoded series route and throw on a non-ok response', async () => {
		const series = 'Saga/Part 1 猫'
		const calls: { url: string; method?: string }[] = []
		globalThis.fetch = (async (
			input: RequestInfo | URL,
			init?: RequestInit,
		) => {
			const url = input instanceof Request ? input.url : input.toString()
			calls.push({ url, method: init?.method })
			if (calls.length === 2) return new Response(null, { status: 500 })
			return jsonResponse(200, { saved: { series, savedAt: 42 } })
		}) as typeof fetch

		expect(await saveReadLaterSeries(series)).toEqual({ series, savedAt: 42 })
		await expect(removeReadLaterSeries(series)).rejects.toThrow('HTTP 500')
		const encoded = `/api/read-later-series/${encodeURIComponent(series)}`
		expect(calls).toEqual([
			{ url: encoded, method: 'PUT' },
			{ url: encoded, method: 'DELETE' },
		])
	})
})

describe('fetchMergedSaves', () => {
	test('combines device saves with server entries when the server answers', async () => {
		await saveOfflineBook(book(1), new Blob(['x']))
		globalThis.fetch = (async () =>
			jsonResponse(200, {
				saves: [{ bookId: id(2), savedAt: 3 }],
			})) as typeof fetch

		const saves = await fetchMergedSaves([book(1), book(2)])

		expect(saves.map((save) => [save.bookId, save.local])).toEqual([
			[id(1), true],
			[id(2), false],
		])
	})

	test('falls back to device saves alone when the server fails', async () => {
		await saveOfflineBook(book(1), new Blob(['x']))
		globalThis.fetch = (async () => jsonResponse(503, {})) as typeof fetch

		const saves = await fetchMergedSaves([])

		expect(saves).toHaveLength(1)
		expect(saves[0]).toMatchObject({
			bookId: id(1),
			name: 'B1.epub',
			local: true,
		})
	})
})

describe('fetchMergedReadLater', () => {
	test('returns book saves and series with current books when the server answers', async () => {
		const saga = seriesBook(1, 'Saga')
		globalThis.fetch = (async () =>
			jsonResponse(200, {
				saves: [],
				seriesSaves: [{ series: 'Saga', savedAt: 3 }],
			})) as typeof fetch

		const merged = await fetchMergedReadLater([saga])

		expect(merged.books).toEqual([])
		expect(merged.series).toEqual([
			{ series: 'Saga', savedAt: 3_000, books: [saga] },
		])
	})

	test('falls back to local books and no series when the server fails', async () => {
		await saveOfflineBook(book(1), new Blob(['x']))
		globalThis.fetch = (async () => jsonResponse(503, {})) as typeof fetch

		const merged = await fetchMergedReadLater([seriesBook(1, 'Saga')])

		expect(merged.books).toHaveLength(1)
		expect(merged.books[0]).toMatchObject({ bookId: id(1), local: true })
		expect(merged.series).toEqual([])
	})
})

describe('loadReadLaterSources and mergeReadLater', () => {
	test('loads device and server sources once, then merges with any later book list', async () => {
		await saveOfflineBook(book(1), new Blob(['x']))
		const requests: string[] = []
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			requests.push(input instanceof Request ? input.url : input.toString())
			return jsonResponse(200, {
				saves: [{ bookId: id(2), savedAt: 3 }],
				seriesSaves: [{ series: 'Saga', savedAt: 4 }],
			})
		}) as typeof fetch

		const sources = await loadReadLaterSources()
		expect(sources.local[0]).not.toHaveProperty('blob')
		// Ids without any metadata are dropped; book 2 appears once the catalog arrives.
		const withoutCatalog = mergeReadLater([], sources)
		const withCatalog = mergeReadLater(
			[seriesBook(1, 'Saga'), book(2)],
			sources,
		)

		expect(requests).toEqual(['/api/read-later'])
		expect(withoutCatalog.books.map((save) => save.bookId)).toEqual([id(1)])
		// Device save (now, in ms) is newer than the server's seconds-based save.
		expect(withCatalog.books.map((save) => save.bookId)).toEqual([id(1), id(2)])
		expect(withCatalog.series).toEqual([
			{ series: 'Saga', savedAt: 4_000, books: [seriesBook(1, 'Saga')] },
		])
	})

	test('keeps device-only saves and no series when the server fails', async () => {
		await saveOfflineBook(book(1), new Blob(['x']))
		globalThis.fetch = (async () => jsonResponse(503, {})) as typeof fetch

		const sources = await loadReadLaterSources()

		expect(sources.remote).toBeUndefined()
		expect(mergeReadLater([book(1)], sources).series).toEqual([])
	})
})
