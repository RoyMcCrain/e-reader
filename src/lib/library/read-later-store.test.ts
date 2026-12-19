import { describe, expect, test } from 'vite-plus/test'

import type { ReadLaterState } from './read-later'
import { createReadLaterStore } from './read-later-store'
import type { ReadLaterStoreDeps } from './read-later-store'

const bookId = 'a'.repeat(64)
const book = {
	id: bookId,
	name: '巻1.epub',
	format: 'epub' as const,
	size: 3,
	genre: 'manga' as const,
	series: 'シリーズ',
	author: '作者',
	authors: ['作者'],
}

const emptyRemote = (): ReadLaterState => ({ books: [], series: [] })

const deferred = <T>() => {
	let resolve!: (value: T) => void
	let reject!: (error: unknown) => void
	const promise = new Promise<T>((done, fail) => {
		resolve = done
		reject = fail
	})
	return { promise, resolve, reject }
}

const deps = (overrides: Partial<ReadLaterStoreDeps>): ReadLaterStoreDeps => ({
	loadRemote: async () => emptyRemote(),
	loadCachedRemote: () => undefined,
	saveCachedRemote: () => undefined,
	loadLocal: async () => [],
	saveRemote: async (id) => ({ bookId: id, savedAt: 10 }),
	removeRemote: async () => undefined,
	saveSeriesRemote: async (series) => ({ series, savedAt: 10 }),
	removeSeriesRemote: async () => undefined,
	download: async () => new File(['x'], book.name),
	saveLocal: async () => undefined,
	removeLocal: async () => undefined,
	pinCover: async () => undefined,
	unpinCover: async () => undefined,
	now: () => 100_000,
	...overrides,
})

describe('readLaterStore', () => {
	test('marks the first load ready only after the remote and local reads settle', async () => {
		const remote = deferred<ReadLaterState>()
		const local = deferred<never[]>()
		const store = createReadLaterStore(
			deps({
				loadRemote: () => remote.promise,
				loadLocal: () => local.promise,
			}),
		)

		const loading = store.reload()
		expect(store.getSnapshot().ready).toBe(false)
		remote.resolve(emptyRemote())
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(store.getSnapshot().ready).toBe(false)
		local.resolve([])
		await loading

		expect(store.getSnapshot().ready).toBe(true)
	})

	test('marks the first load ready even when both reads fail', async () => {
		const store = createReadLaterStore(
			deps({
				loadRemote: async () => {
					throw new Error('remote')
				},
				loadLocal: async () => {
					throw new Error('local')
				},
			}),
		)

		await store.reload()

		expect(store.getSnapshot().ready).toBe(true)
		expect(store.getSnapshot().sources).toBeUndefined()
	})

	test('shows a series save before the server answers and commits it', async () => {
		const saved = deferred<{ series: string; savedAt: number }>()
		const store = createReadLaterStore(
			deps({ saveSeriesRemote: () => saved.promise }),
		)
		await store.reload()

		const mutation = store.saveSeries('Saga')

		expect(
			store.getSnapshot().sources?.remote?.series.map((entry) => entry.series),
		).toEqual(['Saga'])
		saved.resolve({ series: 'Saga', savedAt: 20 })
		expect(await mutation).toBe('saved')
		expect(store.getSnapshot().sources?.remote?.series).toEqual([
			{ series: 'Saga', savedAt: 20 },
		])
	})

	test('persists a committed series save but not its optimistic state', async () => {
		const saved: ReadLaterState[] = []
		const server = deferred<{ series: string; savedAt: number }>()
		const store = createReadLaterStore(
			deps({
				saveCachedRemote: (state) => saved.push(state),
				saveSeriesRemote: () => server.promise,
			}),
		)
		await store.reload()
		const mutation = store.saveSeries('Saga')
		expect(saved).toEqual([{ books: [], series: [] }])
		server.resolve({ series: 'Saga', savedAt: 10 })
		expect(await mutation).toBe('saved')
		expect(saved.at(-1)).toEqual({
			books: [],
			series: [{ series: 'Saga', savedAt: 10 }],
		})
	})

	test('rolls back a series removal when the server write fails', async () => {
		const removal = deferred<void>()
		const store = createReadLaterStore(
			deps({
				loadRemote: async () => ({
					books: [],
					series: [{ series: 'Saga', savedAt: 10 }],
				}),
				removeSeriesRemote: () => removal.promise,
			}),
		)
		await store.reload()

		const mutation = store.removeSeries('Saga')

		expect(store.getSnapshot().sources?.remote?.series).toEqual([])
		removal.reject(new Error('unavailable'))
		expect(await mutation).toBe('failed')
		expect(store.getSnapshot().sources?.remote?.series).toEqual([
			{ series: 'Saga', savedAt: 10 },
		])
	})

	test('shows a book save before the download finishes and stores both sources', async () => {
		const download = deferred<File>()
		const localWrites: string[] = []
		const order: string[] = []
		const store = createReadLaterStore(
			deps({
				download: () => download.promise,
				saveLocal: async (saved) => {
					localWrites.push(saved.id)
					order.push('save')
				},
				pinCover: async (id) => {
					expect(id).toBe(bookId)
					order.push('pin')
				},
			}),
		)
		await store.reload()

		const mutation = store.saveBook(book)

		expect(store.getSnapshot().sources?.local[0]).toMatchObject({
			bookId,
			name: book.name,
			genre: book.genre,
			series: book.series,
			author: book.author,
			authors: book.authors,
		})
		download.resolve(new File(['x'], book.name))
		expect(await mutation).toBe('saved')
		expect(localWrites).toEqual([bookId])
		expect(order).toEqual(['save', 'pin'])
		expect(store.getSnapshot().sources?.remote?.books).toEqual([
			{ bookId, savedAt: 10 },
		])
		expect(store.getSnapshot().sources?.local[0]?.bookId).toBe(bookId)
	})

	test('keeps a saved result when pinning fails and skips pinning after download failure', async () => {
		let pins = 0
		const pinFailure = createReadLaterStore(
			deps({
				pinCover: async () => {
					pins += 1
					throw new Error('cache unavailable')
				},
			}),
		)
		await pinFailure.reload()
		expect(await pinFailure.saveBook(book)).toBe('saved')
		expect(pins).toBe(1)

		const downloadFailure = createReadLaterStore(
			deps({
				download: async () => {
					throw new Error('offline')
				},
				pinCover: async () => {
					pins += 1
				},
			}),
		)
		await downloadFailure.reload()
		expect(await downloadFailure.saveBook(book)).toBe('partial')
		expect(pins).toBe(1)
	})

	test('unpins after local removal and reports a failed unpin as partial', async () => {
		const unpins: string[] = []
		const store = createReadLaterStore(
			deps({
				unpinCover: async (id) => {
					unpins.push(id)
				},
			}),
		)
		await store.reload()
		expect(await store.removeBook(bookId)).toBe('removed')
		expect(unpins).toEqual([bookId])

		const failed = createReadLaterStore(
			deps({
				loadLocal: async () => [
					{ bookId, name: book.name, format: book.format, size: 3, savedAt: 1 },
				],
				unpinCover: async () => {
					throw new Error('cache unavailable')
				},
			}),
		)
		await failed.reload()
		expect(await failed.removeBook(bookId)).toBe('partial')
		// The file is gone, so the save must not stay listed as readable.
		expect(failed.getSnapshot().sources?.local).toEqual([])
	})

	test('rolls back a book save when both the server and offline save fail', async () => {
		const store = createReadLaterStore(
			deps({
				saveRemote: async () => {
					throw new Error('server')
				},
				download: async () => {
					throw new Error('download')
				},
			}),
		)
		await store.reload()

		const mutation = store.saveBook(book)

		expect(store.getSnapshot().sources?.local[0]?.bookId).toBe(bookId)
		expect(await mutation).toBe('failed')
		expect(store.getSnapshot().sources?.local).toEqual([])
		expect(store.getSnapshot().sources?.remote?.books).toEqual([])
	})

	test('a cached remote state is ready before refresh and gets replaced and saved', async () => {
		const remote = deferred<ReadLaterState>()
		const cached = { books: [{ bookId, savedAt: 1 }], series: [] }
		const saved: ReadLaterState[] = []
		const store = createReadLaterStore(
			deps({
				loadCachedRemote: () => cached,
				saveCachedRemote: (state) => saved.push(state),
				loadRemote: () => remote.promise,
			}),
		)
		const loading = store.reload()
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(store.getSnapshot().ready).toBe(true)
		expect(store.getSnapshot().sources?.remote).toEqual(cached)
		const fresh = { books: [], series: [{ series: 'Saga', savedAt: 2 }] }
		remote.resolve(fresh)
		await loading
		expect(store.getSnapshot().sources?.remote).toEqual(fresh)
		expect(saved).toContainEqual(fresh)
	})

	test('a failed remote refresh keeps the cached state and stays ready', async () => {
		const cached = { books: [{ bookId, savedAt: 1 }], series: [] }
		const store = createReadLaterStore(
			deps({
				loadCachedRemote: () => cached,
				loadRemote: async () => {
					throw new Error('offline')
				},
			}),
		)
		await store.reload()
		expect(store.getSnapshot().ready).toBe(true)
		expect(store.getSnapshot().sources?.remote).toEqual(cached)
	})

	test('a denial during the first load keeps device and cached saves without reloading forever', async () => {
		const loading = deferred<ReadLaterState>()
		let loads = 0
		const localSave = {
			bookId,
			name: book.name,
			format: book.format,
			size: book.size,
			savedAt: 100_000,
		}
		const store = createReadLaterStore(
			deps({
				loadRemote: () => {
					loads += 1
					return loading.promise
				},
				loadCachedRemote: () => ({
					books: [{ bookId, savedAt: 1 }],
					series: [{ series: 'Saga', savedAt: 1 }],
				}),
				loadLocal: async () => [localSave],
			}),
		)

		const initialLoad = store.reload()
		loading.reject(new Error('denied'))
		await initialLoad

		expect(loads).toBe(1)
		expect(store.getSnapshot().sources?.local).toEqual([localSave])
		expect(store.getSnapshot().sources?.remote).toEqual({
			books: [{ bookId, savedAt: 1 }],
			series: [{ series: 'Saga', savedAt: 1 }],
		})
	})

	test('a load that started before a mutation cannot overwrite it', async () => {
		const first = deferred<ReadLaterState>()
		const second = deferred<ReadLaterState>()
		let loads = 0
		const store = createReadLaterStore(
			deps({
				loadRemote: () => {
					loads += 1
					return loads === 1 ? first.promise : second.promise
				},
			}),
		)

		const initialLoad = store.reload()
		const mutation = store.saveSeries('Saga')
		expect(await mutation).toBe('saved')
		first.resolve(emptyRemote())
		await initialLoad

		expect(loads).toBe(2)
		second.resolve({
			books: [{ bookId, savedAt: 5 }],
			series: [{ series: 'Saga', savedAt: 10 }],
		})
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(store.getSnapshot().sources?.remote).toEqual({
			books: [{ bookId, savedAt: 5 }],
			series: [{ series: 'Saga', savedAt: 10 }],
		})
	})

	test('a newer removal cancels an earlier save download and wins', async () => {
		const download = deferred<File>()
		let downloadSignal: AbortSignal | undefined
		const removed: string[] = []
		const store = createReadLaterStore(
			deps({
				download: (_book, signal) => {
					downloadSignal = signal
					return download.promise
				},
				removeLocal: async (id) => {
					removed.push(id)
				},
			}),
		)
		await store.reload()

		const save = store.saveBook(book)
		await new Promise((resolve) => setTimeout(resolve, 0))
		const remove = store.removeBook(bookId)

		expect(store.getSnapshot().sources?.local).toEqual([])
		expect(downloadSignal?.aborted).toBe(true)
		download.reject(new Error('aborted'))
		expect(await save).toBe('superseded')
		expect(await remove).toBe('removed')
		expect(removed).toEqual([bookId])
		expect(store.getSnapshot().sources?.local).toEqual([])
		expect(store.getSnapshot().sources?.remote?.books).toEqual([])
	})
})
