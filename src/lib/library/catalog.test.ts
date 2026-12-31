import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { createCatalogStore } from './catalog'
import { subscribeCatalogDenied } from './catalog-access'
import { createMemoryCatalogCollection } from './catalog-db'
import type { StoredBook } from './catalog-db'
import type { CloudBook } from './types'

const a: CloudBook = {
	id: 'a'.repeat(64),
	name: 'A.epub',
	format: 'epub',
	size: 4,
}
const b: CloudBook = {
	id: 'b'.repeat(64),
	name: 'B.epub',
	format: 'epub',
	size: 5,
}
const c: CloudBook = {
	id: 'c'.repeat(64),
	name: 'C.epub',
	format: 'epub',
	size: 6,
}
const response = (books: unknown[], status = 200) =>
	Response.json({ books }, { status })
const stubLocalStorage = () => {
	const values = new Map<string, string>()
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => values.set(key, value),
		removeItem: (key: string) => values.delete(key),
	})
	return values
}
afterEach(() => {
	vi.unstubAllGlobals()
})

const make = (fetcher: typeof fetch, clock = () => 0) =>
	createCatalogStore({
		fetch: fetcher,
		now: clock,
		// The persisted path is covered by catalog-db tests and browser tests.
		openPersistence: async (query) => createMemoryCatalogCollection(query),
	})

describe('catalog store', () => {
	test('catalog diagnostics tracks rows and failed reloads without loading on read', async () => {
		let next: Response = response([a, b])
		const fetcher = vi.fn(async () => next) as typeof fetch
		const store = make(fetcher)
		expect(store.getCatalogDiagnostics()).toMatchObject({
			collectionStatus: 'none',
			rows: 0,
			lastAttemptMs: null,
		})
		expect(fetcher).not.toHaveBeenCalled()
		await store.reloadCatalog()
		expect(store.getCatalogDiagnostics()).toMatchObject({
			rows: 2,
			error: '',
		})
		next = new Response('x', { status: 500 })
		await store.reloadCatalog()
		expect(store.getCatalogDiagnostics()).toMatchObject({
			rows: 2,
			shown: 2,
			error: 'offline',
		})
	})

	test('loads in server order and concurrent subscribers share one GET', async () => {
		let finish!: (response: Response) => void
		const fetcher = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					finish = resolve
				}),
		) as typeof fetch
		const store = make(fetcher)
		const notify = vi.fn()
		const unsubscribe = store.subscribeCatalog(notify)
		store.subscribeCatalog(notify)
		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
		finish(response([b, a]))
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot()).toEqual({
			books: [b, a],
			loading: false,
			error: '',
		})
		unsubscribe()
	})

	test('retains rows on every failure, and classifies redirect and malformed data', async () => {
		let next: Response = response([a])
		const fetcher = vi.fn(async () => next) as typeof fetch
		const store = make(fetcher)
		await store.reloadCatalog()
		for (const [status, error, redirected] of [
			[401, 'auth', false],
			[503, 'unavailable', false],
			[500, 'offline', false],
		] as const) {
			next = new Response('x', {
				status,
				headers: redirected ? { Location: '/' } : undefined,
			})
			await store.reloadCatalog()
			expect(store.getCatalogSnapshot()).toMatchObject({ books: [a], error })
		}
		next = Response.json({ books: [] })
		Object.defineProperty(next, 'redirected', { value: true })
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot().error).toBe('auth')
		next = Response.json({ nope: true })
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot()).toMatchObject({
			books: [a],
			error: 'offline',
		})
	})

	test('an auth failure notifies denial listeners exactly once and keeps saved books', async () => {
		let next: Response = response([a])
		const store = make(vi.fn(async () => next) as typeof fetch)
		const listener = vi.fn()
		const unsubscribe = subscribeCatalogDenied(listener)
		await store.reloadCatalog()
		next = new Response('denied', { status: 403 })
		await store.reloadCatalog()
		expect(listener).toHaveBeenCalledOnce()
		expect(store.getCatalogSnapshot()).toMatchObject({
			books: [a],
			error: 'auth',
		})
		unsubscribe()
	})

	test('failure with no rows settles loading and later success fully replaces the rows', async () => {
		let next: Response = response([a, b])
		const fetcher = vi.fn(async () => next) as typeof fetch
		const store = make(fetcher)
		await store.reloadCatalog()
		next = new Response('x', { status: 500 })
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot()).toMatchObject({
			books: [a, b],
			error: 'offline',
		})
		next = response([c, { ...a, name: 'Changed.epub' }])
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot()).toMatchObject({
			books: [c, { ...a, name: 'Changed.epub' }],
			loading: false,
			error: '',
		})
	})

	test('uses the 30 second freshness boundary and explicit reload always fetches', async () => {
		let time = 100
		const fetcher = vi.fn(async () => response([a])) as typeof fetch
		const store = make(fetcher, () => time)
		await store.readCatalog(new AbortController().signal)
		time += 30_000
		store.subscribeCatalog(() => undefined)
		expect(fetcher).toHaveBeenCalledOnce()
		time += 1
		store.subscribeCatalog(() => undefined)
		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
		await store.reloadCatalog()
		await store.reloadCatalog()
		expect(fetcher).toHaveBeenCalledTimes(4)
	})

	test('read returns stale rows after a failure and rejects on abort', async () => {
		let next: Response = response([a])
		const store = make(vi.fn(async () => next) as typeof fetch)
		await store.reloadCatalog()
		next = new Response('x', { status: 500 })
		await store.reloadCatalog()
		expect(await store.readCatalog(new AbortController().signal)).toEqual({
			ok: true,
			books: [a],
		})
		const empty = make(
			vi.fn(async () => new Response('x', { status: 500 })) as typeof fetch,
		)
		expect(await empty.readCatalog(new AbortController().signal)).toEqual({
			ok: false,
			error: 'offline',
		})
		const aborted = new AbortController()
		aborted.abort()
		await expect(empty.readCatalog(aborted.signal)).rejects.toThrow()
	})

	test('does not let a GET started before commit overwrite committed books', async () => {
		let finish!: (response: Response) => void
		const fetcher = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					finish = resolve
				}),
		) as typeof fetch
		const store = make(fetcher)
		const pending = store.reloadCatalog()
		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
		const committing = store.commitCatalog([b])
		finish(response([a]))
		await Promise.all([pending, committing])
		expect(store.getCatalogSnapshot().books).toEqual([b])
	})

	test('reportCatalogDenied sets auth and notifies denial listeners without dropping rows', async () => {
		const store = make(vi.fn(async () => response([a])) as typeof fetch)
		await store.reloadCatalog()
		const listener = vi.fn()
		const unsubscribe = subscribeCatalogDenied(listener)
		store.reportCatalogDenied()
		expect(store.getCatalogSnapshot()).toMatchObject({
			books: [a],
			error: 'auth',
		})
		expect(listener).toHaveBeenCalledOnce()
		unsubscribe()
	})

	test('shows the network list while storage is still opening, then keeps it', async () => {
		let open!: () => void
		const opened = new Promise<void>((resolve) => {
			open = resolve
		})
		const fetcher = vi.fn(async () => response([b, a])) as typeof fetch
		const store = createCatalogStore({
			fetch: fetcher,
			openPersistence: async (query) => {
				await opened
				return createMemoryCatalogCollection(query)
			},
		})
		const seen: number[] = []
		store.subscribeCatalog(() =>
			seen.push(store.getCatalogSnapshot().books.length),
		)
		await vi.waitFor(() =>
			expect(store.getCatalogSnapshot()).toEqual({
				books: [b, a],
				loading: false,
				error: '',
			}),
		)
		open()
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot().books).toEqual([b, a])
		// The still-empty storage must not blank the list that is already shown.
		expect(seen.slice(seen.indexOf(2))).not.toContain(0)
		// Opening late reuses the request that was already answered.
		expect(fetcher).toHaveBeenCalledOnce()
	})

	// Storage opens after the network answered and restores rows saved by an earlier visit.
	const openWithSaved = async (server: CloudBook[], saved: CloudBook[]) => {
		let open!: () => void
		const opened = new Promise<void>((resolve) => {
			open = resolve
		})
		// JSON copies stand in for rows read back from storage, so no array is shared.
		const restored = JSON.parse(
			JSON.stringify(saved.map((book, position) => ({ ...book, position }))),
		) as StoredBook[]
		let persisted: ReturnType<typeof createMemoryCatalogCollection> | undefined
		const store = createCatalogStore({
			fetch: vi.fn(async () => response(server)) as typeof fetch,
			openPersistence: async () => {
				await opened
				persisted = createMemoryCatalogCollection(async () => restored)
				return persisted
			},
		})
		store.subscribeCatalog(() => undefined)
		await vi.waitFor(() =>
			expect(store.getCatalogSnapshot().books).toEqual(server),
		)
		const networkBooks = store.getCatalogSnapshot().books
		open()
		await store.reloadCatalog()
		return { store, persisted: persisted!, networkBooks }
	}

	test('keeps the newer network list when storage restores an older one', async () => {
		const withAuthors = { ...a, authors: ['著者1', '著者2'] }
		// One book was added since the last visit.
		const added = await openWithSaved([b, a], [b])
		expect(added.store.getCatalogSnapshot().books).toEqual([b, a])
		// The author list was added to a book since the last visit.
		const edited = await openWithSaved([withAuthors], [a])
		expect(edited.store.getCatalogSnapshot().books).toEqual([withAuthors])
		// A book was renamed since the last visit.
		const renamed = { ...a, name: 'A改.epub' }
		const retitled = await openWithSaved([renamed], [a])
		expect(retitled.store.getCatalogSnapshot().books).toEqual([renamed])
	})

	test('follows storage once it restores the same list as the network', async () => {
		const withAuthors = { ...a, authors: ['著者1', '著者2'] }
		const { store, persisted } = await openWithSaved(
			[withAuthors],
			[withAuthors],
		)

		// Another tab adds a book to the shared storage.
		await persisted.utils.writeUpsert([{ ...c, position: 1 }])

		await vi.waitFor(() =>
			expect(store.getCatalogSnapshot().books).toEqual([withAuthors, c]),
		)
	})

	test('keeps the books array when storage restores the network list', async () => {
		const { store, networkBooks } = await openWithSaved([b, a], [b, a])
		expect(store.getCatalogSnapshot().books).toBe(networkBooks)
	})

	test('retries persistence and copies the visible network list without an empty snapshot', async () => {
		const fetcher = vi.fn(async () => response([b, a])) as typeof fetch
		const scheduled: (() => void)[] = []
		let opens = 0
		let persisted: ReturnType<typeof createMemoryCatalogCollection> | undefined
		const store = createCatalogStore({
			fetch: fetcher,
			schedule: (run) => {
				scheduled.push(run)
				return () => undefined
			},
			openPersistence: async (query) => {
				opens += 1
				if (opens === 1) throw new Error('temporary')
				persisted = createMemoryCatalogCollection(query)
				return persisted
			},
		})
		const seen: string[][] = []
		store.subscribeCatalog(() =>
			seen.push(store.getCatalogSnapshot().books.map((book) => book.id)),
		)
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot().books).toEqual([b, a])
		expect(scheduled).toHaveLength(1)
		const requests = vi.mocked(fetcher).mock.calls.length
		scheduled[0]?.()
		await vi.waitFor(() => expect(persisted?.state.size).toBe(2))
		await vi.waitFor(() =>
			expect(store.getCatalogDiagnostics().retrying).toBe(false),
		)
		// Once the list is on screen it never empties or reorders during the switch.
		const shown = seen.slice(seen.findIndex((ids) => ids.length > 0))
		expect(shown.length).toBeGreaterThan(0)
		expect(shown.every((ids) => ids.join() === [b.id, a.id].join())).toBe(true)
		expect(
			[...persisted!.state.values()]
				.sort((x, y) => x.position - y.position)
				.map((book) => book.id),
		).toEqual([b.id, a.id])
		// The switch reuses the shown list instead of asking the server again.
		expect(fetcher).toHaveBeenCalledTimes(requests)
		// Later refreshes go through the persisted collection.
		await store.reloadCatalog()
		expect(fetcher).toHaveBeenCalledTimes(requests + 1)
		expect(store.getCatalogSnapshot()).toEqual({
			books: [b, a],
			loading: false,
			error: '',
		})
	})

	test('does not retry unsupported persistence or import failures', async () => {
		for (const reason of ['unsupported', 'import']) {
			const schedule = vi.fn(() => () => undefined)
			const store = createCatalogStore({
				fetch: vi.fn(async () => response([a])) as typeof fetch,
				schedule,
				openPersistence: async () => {
					throw Object.assign(new Error(reason), { reason })
				},
			})
			await store.reloadCatalog()
			expect(store.getCatalogSnapshot().books).toEqual([a])
			expect(schedule).not.toHaveBeenCalled()
		}
	})

	test('commit during memory fallback is copied to persistent storage', async () => {
		const scheduled: (() => void)[] = []
		let opens = 0
		let persisted: ReturnType<typeof createMemoryCatalogCollection> | undefined
		const store = createCatalogStore({
			fetch: vi.fn(async () => response([a])) as typeof fetch,
			schedule: (run) => {
				scheduled.push(run)
				return () => undefined
			},
			openPersistence: async (query) => {
				if (opens++ === 0) throw new Error('temporary')
				persisted = createMemoryCatalogCollection(query)
				return persisted
			},
		})
		await store.reloadCatalog()
		await store.commitCatalog([c, b])
		scheduled[0]?.()
		await vi.waitFor(() => expect(persisted?.state.size).toBe(2))
		expect(
			[...persisted!.state.values()]
				.sort((x, y) => x.position - y.position)
				.map((book) => book.id),
		).toEqual([c.id, b.id])
	})

	test('revalidates saved rows with their response validator', async () => {
		let conditional = false
		const fetcher = vi.fn(async () => {
			if (conditional) return new Response(null, { status: 304 })
			conditional = true
			return Response.json(
				{ books: [a, b] },
				{ headers: { ETag: 'catalog-v1' } },
			)
		}) as typeof fetch
		const store = createCatalogStore({
			fetch: fetcher,
			openPersistence: async (query) => createMemoryCatalogCollection(query),
		})

		await store.reloadCatalog()
		await store.reloadCatalog()

		expect(store.getCatalogSnapshot().books).toEqual([a, b])
		expect(fetcher).toHaveBeenCalledTimes(2)
		expect(vi.mocked(fetcher).mock.calls[1]?.[1]?.headers).toEqual({
			'If-None-Match': 'catalog-v1',
		})
	})

	test('falls back to a full response when validated rows are unavailable', async () => {
		const local = stubLocalStorage()
		local.set('shiori-catalog-validator-hint', '1')
		let phase = 0
		const fetcher = vi.fn(
			async (_input: RequestInfo | URL, init?: RequestInit) => {
				phase += 1
				if (phase === 1)
					return Response.json({ books: [] }, { headers: { ETag: 'stale-v1' } })
				if (new Headers(init?.headers).get('If-None-Match'))
					return new Response(null, { status: 304 })
				return Response.json(
					{ books: [a] },
					{ headers: { ETag: 'catalog-v2' } },
				)
			},
		) as typeof fetch
		const store = createCatalogStore({
			fetch: fetcher,
			openPersistence: async (query) => createMemoryCatalogCollection(query),
		})

		await store.reloadCatalog()
		await store.reloadCatalog()

		expect(store.getCatalogSnapshot().books).toEqual([a])
		expect(fetcher).toHaveBeenCalledTimes(3)
		expect(vi.mocked(fetcher).mock.calls[1]?.[1]?.headers).toEqual({
			'If-None-Match': 'stale-v1',
		})
		expect(vi.mocked(fetcher).mock.calls[2]?.[1]?.headers).toBeUndefined()
		expect(local.get('shiori-catalog-validator-hint')).toBeUndefined()
	})

	test('persistence opener failure falls back to network results', async () => {
		const fetcher = vi.fn(async () => response([a])) as typeof fetch
		const store = createCatalogStore({
			fetch: fetcher,
			openPersistence: async () => {
				throw new Error('no storage')
			},
		})
		store.subscribeCatalog(() => undefined)
		await store.reloadCatalog()
		expect(store.getCatalogSnapshot().books).toEqual([a])
	})
})
