import type { DBSchema } from 'idb'

import { cachedDatabase } from '#lib/indexed-db'
import { validBookMetadata } from '#lib/library/metadata'
import type { CloudBook } from '#lib/library/types'

export type StoredBook = CloudBook & { position: number }
let latestStorageState: CatalogStorageState | undefined
let storageAttempts = 0
export interface CatalogStorageState {
	mode: 'persisted' | 'memory'
	reason: '' | 'unsupported' | 'import' | 'open' | 'create'
	error: string
	openMs: number
	at: number
	attempt: number
}
export const catalogStorageState = () => latestStorageState
const errorText = (error: unknown) =>
	error instanceof Error ? `${error.name}: ${error.message}` : String(error)
const finishStorageState = (
	startedAt: number,
	mode: CatalogStorageState['mode'],
	reason: CatalogStorageState['reason'],
	error = '',
) => {
	storageAttempts += 1
	latestStorageState = {
		mode,
		reason,
		error,
		openMs: Date.now() - startedAt,
		at: Date.now(),
		attempt: storageAttempts,
	}
}
export interface CatalogCollection {
	state: Map<string, StoredBook>
	status: string
	onFirstReady: (callback: () => void) => () => void
	preload: () => Promise<void>
	subscribeChanges: (callback: () => void) => { unsubscribe: () => void }
	cleanup: () => Promise<void>
	utils: {
		refetch: (options?: { throwOnError?: boolean }) => Promise<unknown[]>
		writeBatch: (callback: () => void) => Promise<void>
		writeDelete: (keys: string[]) => Promise<void>
		writeUpsert: (books: StoredBook[]) => Promise<void>
	}
}

type CatalogStorage = {
	load: () => Promise<StoredBook[]>
	save: (rows: StoredBook[]) => Promise<void>
	subscribe: (
		reload: (rows: StoredBook[]) => void,
		invalidate: () => void,
	) => () => void
}

const validId = (id: unknown) =>
	typeof id === 'string' && /^[a-f\d]{64}$/i.test(id)
const validFormat = (format: unknown) => format === 'epub' || format === 'zip'
const validSize = (size: unknown) =>
	typeof size === 'number' && Number.isFinite(size) && size >= 0
const validStoredBook = (value: unknown): value is StoredBook => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const row = value as Record<string, unknown>
	return (
		validId(row.id) &&
		typeof row.name === 'string' &&
		validFormat(row.format) &&
		validSize(row.size) &&
		validBookMetadata(row) &&
		typeof row.position === 'number' &&
		Number.isFinite(row.position)
	)
}

const sameValue = (left: unknown, right: unknown) =>
	left === right || JSON.stringify(left) === JSON.stringify(right)
const sameRow = (left: StoredBook, right: StoredBook) => {
	const a = left as unknown as Record<string, unknown>
	const b = right as unknown as Record<string, unknown>
	const keys = Object.keys(a)
	return (
		keys.length === Object.keys(b).length &&
		keys.every((key) => key in b && sameValue(a[key], b[key]))
	)
}
const sameRows = (next: StoredBook[], current: StoredBook[]) =>
	next.length === current.length &&
	next.every((row, index) => sameRow(row, current[index]!))

const createCatalogCollection = (
	queryFn: (signal: AbortSignal) => Promise<StoredBook[]>,
	storage?: CatalogStorage,
): CatalogCollection => {
	const state = new Map<string, StoredBook>()
	const listeners = new Set<() => void>()
	const readyListeners = new Set<() => void>()
	let status = 'loading'
	let firstReady = false
	let preloadPromise: Promise<void> | undefined
	let refetchPromise: Promise<StoredBook[]> | undefined
	let writeChain = Promise.resolve()
	let batching = 0
	let batched = false
	let revision = 0
	let persistDirty = false
	const sortedRows = () =>
		[...state.values()].sort((left, right) => left.position - right.position)
	const notify = () => {
		for (const listener of [...listeners]) listener()
	}
	const markReady = () => {
		if (status === 'loading') status = 'ready'
		if (firstReady) return
		firstReady = true
		for (const listener of [...readyListeners]) listener()
	}
	const persist = () => {
		if (!storage) return Promise.resolve()
		const rows = sortedRows()
		writeChain = writeChain
			.catch(() => undefined)
			.then(async () => {
				try {
					await storage.save(rows)
					persistDirty = false
				} catch (error) {
					persistDirty = true
					throw error
				}
			})
		return writeChain
	}
	const replaceRows = (rows: StoredBook[]) => {
		if (sameRows(rows, sortedRows())) return false
		state.clear()
		for (const row of rows) state.set(row.id, row)
		revision += 1
		notify()
		return true
	}
	const refetchRows = () => {
		refetchPromise ??= (async () => {
			const startedRevision = revision
			const rows = await queryFn(new AbortController().signal)
			if (startedRevision !== revision) return sortedRows()
			const changed = replaceRows(rows)
			if (changed || persistDirty) await persist()
			return rows
		})().finally(() => {
			refetchPromise = undefined
		})
		return refetchPromise
	}
	const restore = async () => {
		if (storage) replaceRows(await storage.load())
		markReady()
	}
	const mutate = (run: () => void) => {
		run()
		if (batching) {
			batched = true
			return Promise.resolve()
		}
		notify()
		return persist()
	}
	const collection: CatalogCollection = {
		state,
		get status() {
			return status
		},
		onFirstReady: (callback) => {
			if (firstReady) queueMicrotask(callback)
			else readyListeners.add(callback)
			return () => readyListeners.delete(callback)
		},
		preload: () => {
			preloadPromise ??= (async () => {
				try {
					await restore()
				} catch (error) {
					status = 'crashed'
					throw error
				}
				await refetchRows()
			})()
			return preloadPromise
		},
		subscribeChanges: (callback) => {
			listeners.add(callback)
			return {
				unsubscribe: () => {
					listeners.delete(callback)
				},
			}
		},
		cleanup: async () => {
			listeners.clear()
			readyListeners.clear()
			stopExternal?.()
			await writeChain.catch(() => undefined)
		},
		utils: {
			refetch: async (options) => {
				try {
					return await refetchRows()
				} catch (error) {
					if (options?.throwOnError) throw error
					return []
				}
			},
			writeBatch: async (callback) => {
				batching += 1
				try {
					callback()
				} finally {
					batching -= 1
				}
				if (!batched) return
				batched = false
				notify()
				await persist()
			},
			writeDelete: (keys) =>
				mutate(() => {
					for (const key of keys) {
						if (state.delete(key)) revision += 1
					}
				}),
			writeUpsert: (books) =>
				mutate(() => {
					for (const book of books) {
						const current = state.get(book.id)
						if (!current || !sameRow(current, book)) revision += 1
						state.set(book.id, book)
					}
				}),
		},
	}
	const stopExternal = storage?.subscribe(
		(rows) => {
			replaceRows(rows)
		},
		() => {
			revision += 1
		},
	)
	return collection
}

export const createMemoryCatalogCollection = (
	queryFn: (signal: AbortSignal) => Promise<StoredBook[]>,
): CatalogCollection => createCatalogCollection(queryFn)

const persistenceSupported = () =>
	typeof window !== 'undefined' &&
	window.isSecureContext &&
	typeof indexedDB !== 'undefined'

interface CatalogSnapshotRecord {
	id: 'books'
	json: string
	updatedAt: number
}
interface CatalogDatabase extends DBSchema {
	catalog: { key: string; value: CatalogSnapshotRecord }
}

const database = cachedDatabase<CatalogDatabase>('reader-catalog', 1, (db) => {
	if (!db.objectStoreNames.contains('catalog'))
		db.createObjectStore('catalog', { keyPath: 'id' })
})

const parseSnapshot = (json: string): StoredBook[] => {
	try {
		const value = JSON.parse(json) as unknown
		if (!value || typeof value !== 'object' || Array.isArray(value)) return []
		const books = (value as { books?: unknown }).books
		return Array.isArray(books) ? books.filter(validStoredBook) : []
	} catch {
		return []
	}
}

const createSnapshotStorage = (): CatalogStorage => {
	let lastJson = ''
	let channel: BroadcastChannel | undefined
	const load = async () => {
		const db = await database()
		const record = await db.get('catalog', 'books')
		if (!record) return []
		lastJson = record.json
		return parseSnapshot(record.json)
	}
	const save = async (rows: StoredBook[]) => {
		const json = JSON.stringify({ books: rows })
		if (json === lastJson) return
		const db = await database()
		const tx = db.transaction('catalog', 'readwrite')
		await tx.store.put({ id: 'books', json, updatedAt: Date.now() })
		await tx.done
		lastJson = json
		channel?.postMessage('changed')
	}
	return {
		load,
		save,
		subscribe: (reload, invalidate) => {
			if (typeof BroadcastChannel === 'undefined') return () => undefined
			channel ??= new BroadcastChannel('shiori-catalog-snapshot')
			channel.onmessage = () => {
				invalidate()
				void load().then(reload)
			}
			return () => {
				channel?.close()
				channel = undefined
			}
		},
	}
}

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number) => {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		return await Promise.race([
			promise,
			new Promise<T>((_resolve, reject) => {
				timer = setTimeout(
					() => reject(new Error('Catalog storage open timed out')),
					timeoutMs,
				)
			}),
		])
	} finally {
		if (timer !== undefined) clearTimeout(timer)
	}
}

export const openCatalogCollection = async (
	queryFn: (signal: AbortSignal) => Promise<StoredBook[]>,
	timeoutMs = 10_000,
): Promise<CatalogCollection> => {
	const startedAt = Date.now()
	if (!persistenceSupported()) {
		finishStorageState(startedAt, 'memory', 'unsupported')
		throw Object.assign(new Error('Persistence unsupported'), {
			reason: 'unsupported',
		})
	}
	try {
		await withTimeout(database(), timeoutMs)
		finishStorageState(startedAt, 'persisted', '')
		return createCatalogCollection(queryFn, createSnapshotStorage())
	} catch (error) {
		return persistentFailure(startedAt, 'open', error)
	}
}

const persistentFailure = (
	startedAt: number,
	reason: CatalogStorageState['reason'],
	cause: unknown,
): never => {
	const error = errorText(cause)
	finishStorageState(startedAt, 'memory', reason, error)
	// The store that asked for storage reports the failure, once per page.
	throw Object.assign(cause instanceof Error ? cause : new Error(error), {
		reason,
	})
}
