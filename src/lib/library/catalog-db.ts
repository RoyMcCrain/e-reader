import type { DBSchema } from 'idb'

import { cachedDatabase } from '#lib/indexed-db'
import {
	sameBook,
	sameBooksInOrder,
	validCloudBook,
} from '#lib/library/cloud-book'
import type { CloudBook } from '#lib/library/types'

export type StoredBook = CloudBook & { position: number }
export type CatalogQueryResult =
	| StoredBook[]
	| { rows: StoredBook[]; validator?: string; unchanged?: boolean }
type CatalogQueryFn = (
	signal: AbortSignal,
	validator?: string,
) => Promise<CatalogQueryResult>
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
	revision: number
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

type StoredCatalog = {
	rows: StoredBook[]
	validator?: string
}

type CatalogStorage = {
	load: () => Promise<StoredCatalog>
	save: (rows: StoredBook[], validator?: string) => Promise<void>
	subscribe: (
		reload: (stored: StoredCatalog) => void,
		invalidate: () => void,
	) => () => void
}

const validStoredBook = (value: unknown): value is StoredBook => {
	if (!validCloudBook(value)) return false
	const position = (value as StoredBook).position
	return typeof position === 'number' && Number.isFinite(position)
}

const queryRows = (result: CatalogQueryResult) =>
	Array.isArray(result) ? { rows: result } : result

// This is only a startup hint. The validator itself is stored atomically with the rows.
const validatorHintKey = 'shiori-catalog-validator-hint'
export const readCatalogValidatorHint = () => {
	try {
		if (typeof localStorage === 'undefined') return false
		return localStorage.getItem(validatorHintKey) !== null
	} catch {
		return false
	}
}
export const writeCatalogValidatorHint = (enabled: boolean) => {
	try {
		if (typeof localStorage === 'undefined') return
		if (enabled) localStorage.setItem(validatorHintKey, '1')
		else localStorage.removeItem(validatorHintKey)
	} catch {
		// Conditional reloads are only an optimization.
	}
}

const createCatalogCollection = (
	queryFn: CatalogQueryFn,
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
	let validator: string | undefined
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
					await storage.save(rows, validator)
					persistDirty = false
				} catch (error) {
					persistDirty = true
					throw error
				}
			})
		return writeChain
	}
	const replaceRows = (rows: StoredBook[]) => {
		if (sameBooksInOrder(rows, sortedRows())) return false
		state.clear()
		for (const row of rows) state.set(row.id, row)
		revision += 1
		notify()
		return true
	}
	const refetchRows = () => {
		refetchPromise ??= (async () => {
			const startedRevision = revision
			const result = queryRows(
				await queryFn(new AbortController().signal, validator),
			)
			if (startedRevision !== revision) return sortedRows()
			if (result.validator !== undefined) validator = result.validator
			else if (!result.unchanged) validator = undefined
			const changed = replaceRows(result.rows)
			const storeValidator = result.validator !== undefined && !result.unchanged
			if (changed || persistDirty || storeValidator) await persist()
			return result.rows
		})().finally(() => {
			refetchPromise = undefined
		})
		return refetchPromise
	}
	const restore = async () => {
		if (storage) {
			const stored = await storage.load()
			validator = stored.validator
			replaceRows(stored.rows)
		}
		markReady()
	}
	const mutate = (run: () => void) => {
		validator = undefined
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
		get revision() {
			return revision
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
						if (!current || !sameBook(current, book)) revision += 1
						state.set(book.id, book)
					}
				}),
		},
	}
	const stopExternal = storage?.subscribe(
		(stored) => {
			validator = stored.validator
			replaceRows(stored.rows)
		},
		() => {
			revision += 1
		},
	)
	return collection
}

export const createMemoryCatalogCollection = (
	queryFn: CatalogQueryFn,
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

const parseSnapshot = (json: string): StoredCatalog => {
	try {
		const value = JSON.parse(json) as unknown
		if (!value || typeof value !== 'object' || Array.isArray(value))
			return { rows: [] }
		const snapshot = value as { books?: unknown; validator?: unknown }
		return {
			rows: Array.isArray(snapshot.books)
				? snapshot.books.filter(validStoredBook)
				: [],
			validator:
				typeof snapshot.validator === 'string' ? snapshot.validator : undefined,
		}
	} catch {
		return { rows: [] }
	}
}

const createSnapshotStorage = (): CatalogStorage => {
	let lastJson = ''
	let channel: BroadcastChannel | undefined
	const load = async () => {
		const db = await database()
		const record = await db.get('catalog', 'books')
		if (!record) return { rows: [] }
		lastJson = record.json
		return parseSnapshot(record.json)
	}
	const save = async (rows: StoredBook[], validator?: string) => {
		const json = JSON.stringify({ books: rows, validator })
		if (json !== lastJson) {
			const db = await database()
			const tx = db.transaction('catalog', 'readwrite')
			await tx.store.put({ id: 'books', json, updatedAt: Date.now() })
			await tx.done
			lastJson = json
			channel?.postMessage('changed')
		}
		writeCatalogValidatorHint(validator !== undefined)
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
	queryFn: CatalogQueryFn,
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
