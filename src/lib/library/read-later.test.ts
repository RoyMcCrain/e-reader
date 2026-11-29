import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test'

import { saveOfflineBook, removeOfflineBook } from './offline-books'
import {
	fetchMergedSaves,
	listReadLater,
	mergeSavedBooks,
	removeReadLater,
	saveReadLater,
} from './read-later'
import type { CloudBook } from './types'

const id = (index: number) => index.toString(16).padStart(64, '0')
const book = (index: number, name = `B${index}.epub`): CloudBook => ({
	id: id(index),
	name,
	format: 'epub',
	size: 10,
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
			[book(1, 'Cloud.epub')],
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
			return new Response(null, { status: calls.length === 2 ? 500 : 200 })
		}) as typeof fetch

		await saveReadLater(id(1))
		await expect(removeReadLater(id(1))).rejects.toThrow('HTTP 500')
		expect(calls).toEqual([
			{ url: `/api/read-later/${id(1)}`, method: 'PUT' },
			{ url: `/api/read-later/${id(1)}`, method: 'DELETE' },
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
