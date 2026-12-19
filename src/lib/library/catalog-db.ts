import { createCollection } from '@tanstack/db'
import { QueryClient } from '@tanstack/query-core'
import { queryCollectionOptions } from '@tanstack/query-db-collection'

import type { CloudBook } from '#lib/library/types'

export type StoredBook = CloudBook & { position: number }
let persistenceWarningLogged = false
const warnPersistence = () => {
	if (persistenceWarningLogged) return
	persistenceWarningLogged = true
	console.warn('Catalog persistence unavailable')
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

export const openCatalogCollection = async (
	queryFn: (signal: AbortSignal) => Promise<StoredBook[]>,
): Promise<CatalogCollection> => {
	if (
		typeof window === 'undefined' ||
		!window.isSecureContext ||
		!('storage' in navigator)
	) {
		warnPersistence()
		return createMemoryCatalogCollection(queryFn)
	}
	try {
		const {
			BrowserCollectionCoordinator,
			createBrowserWASQLitePersistence,
			openBrowserWASQLiteOPFSDatabase,
			persistedCollectionOptions,
		} = await import('@tanstack/browser-db-sqlite-persistence')
		const database = await openBrowserWASQLiteOPFSDatabase({
			databaseName: 'shiori.sqlite',
			timeoutMs: 5000,
		})
		const coordinator = new BrowserCollectionCoordinator({ dbName: 'shiori' })
		const persistence = createBrowserWASQLitePersistence({
			database,
			coordinator,
		})
		return createCollection(
			persistedCollectionOptions({
				...syncOptions(queryFn),
				persistence,
				schemaVersion: 1,
				initialRender: { strategy: 'network-first', networkTimeoutMs: 0 },
			}),
		) as CatalogCollection
	} catch {
		warnPersistence()
		return createMemoryCatalogCollection(queryFn)
	}
}
