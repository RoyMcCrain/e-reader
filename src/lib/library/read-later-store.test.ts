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
	loadLocal: async () => [],
	saveRemote: async (id) => ({ bookId: id, savedAt: 10 }),
	removeRemote: async () => undefined,
	saveSeriesRemote: async (series) => ({ series, savedAt: 10 }),
	removeSeriesRemote: async () => undefined,
	download: async () => new File(['x'], book.name),
	saveLocal: async () => undefined,
	removeLocal: async () => undefined,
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
		const store = createReadLaterStore(
			deps({
				download: () => download.promise,
				saveLocal: async (saved) => {
					localWrites.push(saved.id)
				},
			}),
		)
		await store.reload()

		const mutation = store.saveBook(book)

		expect(store.getSnapshot().sources?.local[0]).toMatchObject({
			bookId,
			name: book.name,
		})
		download.resolve(new File(['x'], book.name))
		expect(await mutation).toBe('saved')
		expect(localWrites).toEqual([bookId])
		expect(store.getSnapshot().sources?.remote?.books).toEqual([
			{ bookId, savedAt: 10 },
		])
		expect(store.getSnapshot().sources?.local[0]?.bookId).toBe(bookId)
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

	test('clearing remote state removes shared cloud entries', async () => {
		const store = createReadLaterStore(
			deps({
				loadRemote: async () => ({
					books: [{ bookId, savedAt: 1 }],
					series: [{ series: 'Saga', savedAt: 1 }],
				}),
			}),
		)
		await store.reload()
		expect(store.getSnapshot().sources?.remote?.books).toHaveLength(1)

		store.clearRemote()

		expect(store.getSnapshot().sources?.remote).toBeUndefined()
	})

	test('a denial during the first load keeps device saves without reloading forever', async () => {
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
				loadLocal: async () => [localSave],
			}),
		)

		const initialLoad = store.reload()
		store.clearRemote()
		loading.resolve({ books: [{ bookId, savedAt: 1 }], series: [] })
		await initialLoad

		expect(loads).toBe(1)
		expect(store.getSnapshot().sources?.local).toEqual([localSave])
		expect(store.getSnapshot().sources?.remote).toBeUndefined()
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
