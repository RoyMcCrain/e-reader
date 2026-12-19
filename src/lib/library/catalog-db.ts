import { createCollection } from '@tanstack/db'
import { QueryClient } from '@tanstack/query-core'
import { queryCollectionOptions } from '@tanstack/query-db-collection'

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

const syncOptions = (queryFn: (signal: AbortSignal) => Promise<StoredBook[]>) =>
	queryCollectionOptions({
		id: 'catalog-books',
		queryKey: ['catalog-db', 'books'],
		queryFn: ({ signal }) => queryFn(signal),
		queryClient: new QueryClient(),
		getKey: (book: StoredBook) => book.id,
		retry: false,
		networkMode: 'always',
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
		refetchInterval: false,
	})

export const createMemoryCatalogCollection = (
	queryFn: (signal: AbortSignal) => Promise<StoredBook[]>,
): CatalogCollection =>
	createCollection(syncOptions(queryFn)) as CatalogCollection

const persistenceSupported = () =>
	typeof window !== 'undefined' &&
	window.isSecureContext &&
	typeof navigator !== 'undefined' &&
	'storage' in navigator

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
	let persistenceModule: typeof import('@tanstack/browser-db-sqlite-persistence')
	try {
		persistenceModule = await import('@tanstack/browser-db-sqlite-persistence')
	} catch (error) {
		return persistentFailure(startedAt, 'import', error)
	}
	let database: Awaited<
		ReturnType<typeof persistenceModule.openBrowserWASQLiteOPFSDatabase>
	>
	try {
		database = await persistenceModule.openBrowserWASQLiteOPFSDatabase({
			databaseName: 'shiori.sqlite',
			timeoutMs,
		})
	} catch (error) {
		return persistentFailure(startedAt, 'open', error)
	}
	try {
		const coordinator = new persistenceModule.BrowserCollectionCoordinator({
			dbName: 'shiori',
		})
		const persistence = persistenceModule.createBrowserWASQLitePersistence({
			database,
			coordinator,
		})
		const collection = createCollection(
			persistenceModule.persistedCollectionOptions({
				...syncOptions(queryFn),
				persistence,
				schemaVersion: 1,
				initialRender: { strategy: 'network-first', networkTimeoutMs: 0 },
			}),
		) as CatalogCollection
		finishStorageState(startedAt, 'persisted', '')
		return collection
	} catch (error) {
		return persistentFailure(startedAt, 'create', error)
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
