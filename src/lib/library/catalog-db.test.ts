import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { openCatalogCollection } from './catalog-db'
import type { StoredBook } from './catalog-db'

const book = (digit: string, position: number): StoredBook => ({
	id: digit.repeat(64),
	name: `${digit}.epub`,
	format: 'epub',
	size: 1,
	position,
})
const a = book('a', 0)
const b = book('b', 1)
const c = book('c', 0)
const failingQuery = async (): Promise<StoredBook[]> => {
	throw new Error('offline')
}
const openPersisted = (
	query: (
		signal?: AbortSignal,
		validator?: string,
	) => Promise<
		| StoredBook[]
		| { rows: StoredBook[]; validator?: string; unchanged?: boolean }
	>,
) => {
	vi.stubGlobal('window', { isSecureContext: true })
	return openCatalogCollection(query, 1000)
}
const stubLocalStorage = () => {
	const values = new Map<string, string>()
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => values.set(key, value),
		removeItem: (key: string) => values.delete(key),
	})
	return values
}
const positions = (rows: StoredBook[]) =>
	[...rows]
		.sort((left, right) => left.position - right.position)
		.map((row) => row.id)
const savedBooks = async (): Promise<StoredBook[]> => {
	const raw = await openDB('reader-catalog', 1)
	if (!raw.objectStoreNames.contains('catalog')) {
		raw.close()
		return []
	}
	const record = (await raw.get('catalog', 'books')) as
		| { json?: unknown }
		| undefined
	raw.close()
	try {
		const snapshot = JSON.parse(
			typeof record?.json === 'string' ? record.json : '{}',
		) as { books?: unknown }
		return Array.isArray(snapshot.books) ? (snapshot.books as StoredBook[]) : []
	} catch {
		return []
	}
}

afterEach(async () => {
	vi.restoreAllMocks()
	const raw = await openDB('reader-catalog', 1)
	if (raw.objectStoreNames.contains('catalog')) await raw.clear('catalog')
	raw.close()
	vi.unstubAllGlobals()
})

describe('catalog snapshot persistence', () => {
	test('restores the last network snapshot when a later open cannot reach the network', async () => {
		const first = await openPersisted(async () => [a, b])
		await first.preload()
		await first.cleanup()

		const offline = await openPersisted(failingQuery)
		await offline.preload().catch(() => undefined)

		expect(positions([...offline.state.values()])).toEqual([a.id, b.id])
		expect(offline.status).toBe('ready')
		await offline.cleanup()
	})

	test('persists batched upserts and deletes in position order', async () => {
		const first = await openPersisted(async () => [a, b])
		await first.preload()
		await first.utils.writeBatch(() => {
			void first.utils.writeDelete([a.id])
			void first.utils.writeUpsert([c])
		})
		await first.cleanup()

		const offline = await openPersisted(failingQuery)
		await offline.preload().catch(() => undefined)

		expect(positions([...offline.state.values()])).toEqual([c.id, b.id])
		await offline.cleanup()
	})

	test('does not publish or rewrite rows when a refetch returns an equal list', async () => {
		let now = 1000
		vi.spyOn(Date, 'now').mockImplementation(() => now)
		let source = [a, b]
		const collection = await openPersisted(async () =>
			source.map((row) => ({ ...row })),
		)
		await collection.preload()
		const savedUpdatedAt = async () => {
			const raw = await openDB('reader-catalog', 1)
			const record = (await raw.get('catalog', 'books')) as
				| { updatedAt?: unknown }
				| undefined
			raw.close()
			return typeof record?.updatedAt === 'number'
				? record.updatedAt
				: undefined
		}
		expect(await savedUpdatedAt()).toBe(1000)
		let notifications = 0
		collection.subscribeChanges(() => {
			notifications += 1
		})

		now = 2000
		await collection.utils.refetch({ throwOnError: true })
		expect(notifications).toBe(0)
		expect(await savedUpdatedAt()).toBe(1000)

		now = 3000
		source = [{ ...a, name: 'changed.epub' }, b]
		await collection.utils.refetch({ throwOnError: true })
		expect(notifications).toBe(1)
		expect(await savedUpdatedAt()).toBe(3000)
		await collection.cleanup()
	})

	test('keeps rows received from another tab when an older refetch finishes later', async () => {
		let start!: () => void
		let finish!: (rows: StoredBook[]) => void
		const started = new Promise<void>((resolve) => {
			start = resolve
		})
		const slowRows = new Promise<StoredBook[]>((resolve) => {
			finish = resolve
		})
		const listener = await openPersisted(() => {
			start()
			return slowRows
		})
		const preload = listener.preload()
		await started

		const writer = await openPersisted(async () => [a, c])
		await writer.preload()
		await vi.waitFor(() =>
			expect(positions([...listener.state.values()])).toEqual([a.id, c.id]),
		)

		finish([a, b])
		await preload

		expect(positions([...listener.state.values()])).toEqual([a.id, c.id])
		expect(positions(await savedBooks())).toEqual([a.id, c.id])
		await listener.cleanup()
		await writer.cleanup()
	})

	test('rewrites the current rows after a snapshot save failure', async () => {
		const put = vi
			.spyOn(IDBObjectStore.prototype, 'put')
			.mockImplementationOnce(() => {
				throw new Error('quota')
			})
		const collection = await openPersisted(async () => [a, b])
		await collection.preload().catch(() => undefined)
		expect(await savedBooks()).toEqual([])

		put.mockRestore()
		await collection.utils.refetch({ throwOnError: true })

		expect(positions(await savedBooks())).toEqual([a.id, b.id])
		await collection.cleanup()
	})

	test('stores a full-response validator and keeps it for an unchanged revalidation', async () => {
		const local = stubLocalStorage()
		let now = 1000
		vi.spyOn(Date, 'now').mockImplementation(() => now)
		let unchanged = false
		const collection = await openPersisted(async () => {
			const rows = [a, b].map((row) => ({ ...row }))
			const result = {
				rows,
				validator: 'catalog-v1',
				...(unchanged ? { unchanged: true } : {}),
			}
			unchanged = true
			return result
		})
		await collection.preload()
		expect(local.get('shiori-catalog-validator-hint')).toBe('1')
		const savedUpdatedAt = async () => {
			const raw = await openDB('reader-catalog', 1)
			const record = (await raw.get('catalog', 'books')) as
				| { updatedAt?: unknown }
				| undefined
			raw.close()
			return record?.updatedAt
		}
		expect(await savedUpdatedAt()).toBe(1000)
		const raw = await openDB('reader-catalog', 1)
		const record = (await raw.get('catalog', 'books')) as
			| { json?: string }
			| undefined
		raw.close()
		expect(JSON.parse(record?.json ?? '{}')).toMatchObject({
			validator: 'catalog-v1',
		})

		now = 2000
		await collection.utils.refetch({ throwOnError: true })

		expect(await savedUpdatedAt()).toBe(1000)
		expect(local.get('shiori-catalog-validator-hint')).toBe('1')
		await collection.cleanup()
	})

	test('restores the validator atomically saved with the rows', async () => {
		const raw = await openDB('reader-catalog', 1)
		await raw.put('catalog', {
			id: 'books',
			json: JSON.stringify({ books: [a, b], validator: 'catalog-v1' }),
			updatedAt: 1,
		})
		raw.close()
		const seen: Array<string | undefined> = []
		const collection = await openPersisted(async (_signal, validator) => {
			seen.push(validator)
			return { rows: [a, b], validator: 'catalog-v1', unchanged: true }
		})

		await collection.preload()

		expect(seen).toEqual(['catalog-v1'])
		expect(positions([...collection.state.values()])).toEqual([a.id, b.id])
		await collection.cleanup()
	})

	test('clears a validator when local writes make the saved list diverge', async () => {
		const local = stubLocalStorage()
		const collection = await openPersisted(async () => ({
			rows: [a, b],
			validator: 'catalog-v1',
		}))
		await collection.preload()
		expect(local.get('shiori-catalog-validator-hint')).toBe('1')

		await collection.utils.writeUpsert([{ ...a, name: 'changed.epub' }])

		expect(local.get('shiori-catalog-validator-hint')).toBeUndefined()
		const raw = await openDB('reader-catalog', 1)
		const record = (await raw.get('catalog', 'books')) as
			| { json?: string }
			| undefined
		raw.close()
		expect(
			(JSON.parse(record?.json ?? '{}') as { validator?: unknown }).validator,
		).toBeUndefined()
		await collection.cleanup()
	})

	test('ignores malformed rows in a stored snapshot', async () => {
		const raw = await openDB('reader-catalog', 1)
		await raw.put('catalog', {
			id: 'books',
			json: JSON.stringify({ books: [a, { ...b, id: 'bad' }] }),
			updatedAt: 1,
		})
		raw.close()

		const offline = await openPersisted(failingQuery)
		await offline.preload().catch(() => undefined)

		expect(positions([...offline.state.values()])).toEqual([a.id])
		await offline.cleanup()
	})
})
