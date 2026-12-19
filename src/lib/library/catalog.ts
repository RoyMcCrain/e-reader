import { notifyCatalogDenied } from './catalog-access'
import {
	createMemoryCatalogCollection,
	openCatalogCollection,
} from './catalog-db'
import { catalogStorageState } from './catalog-db'
import type {
	CatalogCollection,
	CatalogStorageState,
	StoredBook,
} from './catalog-db'
import { validBookMetadata } from './metadata'
import type { CloudBook } from './types'

export type CatalogError = 'auth' | 'offline' | 'unavailable'
export type CatalogResult =
	| { ok: true; books: CloudBook[] }
	| { ok: false; error: CatalogError }

export interface CatalogSnapshot {
	books: CloudBook[]
	loading: boolean
	error: '' | CatalogError
}

export interface CatalogDiagnostics {
	storage: CatalogStorageState | undefined
	collectionStatus: string
	rows: number
	shown: number
	loading: boolean
	error: '' | CatalogError
	lastAttemptMs: number | null
	// Set when the list left persisted storage after it had opened.
	fallback: '' | 'open-rejected' | 'crashed'
}

type Dependencies = {
	fetch: typeof fetch
	now: () => number
	openPersistence: (
		query: (signal: AbortSignal) => Promise<StoredBook[]>,
	) => Promise<CatalogCollection>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const validId = (id: unknown) =>
	typeof id === 'string' && /^[a-f\d]{64}$/i.test(id)
const validFormat = (format: unknown) => format === 'epub' || format === 'zip'
const validSize = (size: unknown) =>
	typeof size === 'number' && Number.isFinite(size) && size >= 0
const validBook = (value: unknown): value is CloudBook => {
	if (!isRecord(value)) return false
	return (
		validId(value.id) &&
		typeof value.name === 'string' &&
		validFormat(value.format) &&
		validSize(value.size) &&
		validBookMetadata(value)
	)
}

export const booksFromResponse = (value: unknown): CloudBook[] => {
	if (!isRecord(value) || !Array.isArray(value.books))
		throw new Error('Invalid book list response')
	return value.books.filter(validBook)
}
export const strictBooksFromResponse = (
	value: unknown,
): CloudBook[] | undefined => {
	if (!isRecord(value) || !Array.isArray(value.books)) return undefined
	return value.books.every(validBook) ? value.books : undefined
}

export const serverCatalogSnapshot: CatalogSnapshot = {
	books: [],
	loading: true,
	error: '',
}
const classify = (response: Response): CatalogError | undefined => {
	if (response.redirected || response.status === 401 || response.status === 403)
		return 'auth'
	if (response.status === 503) return 'unavailable'
	return response.ok ? undefined : 'offline'
}
const fingerprint = (books: CloudBook[]) =>
	JSON.stringify(
		books.map((book) =>
			Object.entries(book).sort(([left], [right]) => left.localeCompare(right)),
		),
	)
const plainBook = (stored: StoredBook): CloudBook => {
	const book = Object.fromEntries(
		Object.entries(stored).filter(
			([key]) => !key.startsWith('$') && key !== 'position',
		),
	)
	return book as CloudBook
}

export const createCatalogStore = (
	dependencies: Partial<Dependencies> = {},
) => {
	const fetcher = dependencies.fetch ?? fetch
	const now = dependencies.now ?? Date.now
	const openPersistence = dependencies.openPersistence ?? openCatalogCollection
	let snapshot = serverCatalogSnapshot
	let collection: CatalogCollection | undefined
	let opening: Promise<void> | undefined
	let pending: Promise<void> | undefined
	let attemptedAt = -Infinity
	let revision = 0
	let committedBooks: CloudBook[] | undefined
	// Outcome of the latest list request. A failure is published once the saved rows are in.
	let outcome: '' | CatalogError = ''
	const started = new WeakSet<CatalogCollection>()
	let persistenceWarned = false
	let fallback: CatalogDiagnostics['fallback'] = ''
	const listeners = new Set<() => void>()
	const publish = (next: CatalogSnapshot) => {
		snapshot = next
		for (const listener of listeners) listener()
	}
	const warnPersistence = (error?: unknown) => {
		if (persistenceWarned) return
		persistenceWarned = true
		console.warn('Catalog persistence unavailable', error)
	}
	const rows = (target: CatalogCollection): CloudBook[] =>
		[...target.state.values()]
			.sort((left, right) => left.position - right.position)
			.map(plainBook)
	// The newest server list is shown at once; storage catches up after it has opened and restored.
	let fresh: CloudBook[] | undefined
	const visible = (target: CatalogCollection) => {
		const stored = rows(target)
		if (fresh && fingerprint(stored) === fingerprint(fresh)) fresh = undefined
		return fresh ?? stored
	}
	// Row changes (restore, another tab, the network) keep the current error and loading state.
	const syncSnapshot = () => {
		if (!collection) return
		const books = visible(collection)
		publish({
			books,
			loading: books.length === 0 && snapshot.loading,
			error: snapshot.error,
		})
	}
	const settled = new WeakSet<CatalogCollection>()
	const settle = (target: CatalogCollection) => {
		if (collection !== target) return
		settled.add(target)
		publish({ books: visible(target), loading: false, error: outcome })
	}
	// A request can outlive the load that started it (saved rows make the collection ready first).
	const report = (result: '' | CatalogError) => {
		outcome = result
		const target = collection
		if (target && settled.has(target)) queueMicrotask(() => settle(target))
	}
	const currentCommit = () => committedBooks
	const request = async (signal?: AbortSignal): Promise<StoredBook[]> => {
		const startedRevision = revision
		const fail = (error: CatalogError) => {
			if (startedRevision === revision) report(error)
			return new Error(error)
		}
		let response: Response
		try {
			response = await fetcher('/api/books', {
				credentials: 'same-origin',
				cache: 'no-store',
				signal,
			})
		} catch (error) {
			if (signal?.aborted) throw error
			throw fail('offline')
		}
		const denied = classify(response)
		if (denied) {
			await response.body?.cancel().catch(() => undefined)
			if (denied === 'auth') notifyCatalogDenied()
			throw fail(denied)
		}
		const books = await response
			.json()
			.then(booksFromResponse)
			.catch(() => undefined)
		if (!books) throw fail('offline')
		// A commit landed while this request was in flight; its list wins.
		if (startedRevision !== revision)
			return (
				currentCommit()?.map((book, position) => ({ ...book, position })) ??
				(collection ? [...collection.state.values()] : [])
			)
		fresh = books
		outcome = ''
		publish({ books, loading: false, error: '' })
		return books.map((book, position) => ({ ...book, position }))
	}
	// The first request starts while storage is still opening, so opening never delays the network.
	let early: Promise<StoredBook[]> | undefined
	const requestEarly = () => {
		if (collection || early) return
		early = request()
		early.catch(() => undefined)
	}
	const query = (signal: AbortSignal): Promise<StoredBook[]> => {
		const queuedBooks = currentCommit()
		if (queuedBooks)
			return Promise.resolve(
				queuedBooks.map((book, position) => ({ ...book, position })),
			)
		const started = early
		early = undefined
		return started ?? request(signal)
	}
	const installCollection = (opened: CatalogCollection) => {
		collection = opened
		opened.subscribeChanges(syncSnapshot)
		opened.onFirstReady(syncSnapshot)
		const books = visible(opened)
		if (books.length) publish({ books, loading: false, error: snapshot.error })
	}
	const fallbackFromCrash = (crashed: CatalogCollection) => {
		const retained = rows(crashed)
		fallback = 'crashed'
		warnPersistence()
		void crashed.cleanup().catch(() => undefined)
		collection = undefined
		opening = undefined
		const savedError = snapshot.error
		opening = Promise.resolve(createMemoryCatalogCollection(query)).then(
			(replacement) => {
				installCollection(replacement)
				if (retained.length) {
					void replacement.utils
						.writeBatch(() => {
							void replacement.utils.writeUpsert(
								retained.map((book, position) => ({ ...book, position })),
							)
						})
						.catch(() => undefined)
				}
				publish({ ...snapshot, error: savedError })
			},
		)
	}
	const ensureOpen = () => {
		if (opening) return
		opening = openPersistence(query)
			.then(installCollection)
			.catch((error: unknown) => {
				fallback = 'open-rejected'
				warnPersistence(error)
				installCollection(createMemoryCatalogCollection(query))
			})
	}
	const refetch = (): Promise<void> => {
		if (pending) return pending
		attemptedAt = now()
		ensureOpen()
		requestEarly()
		pending = (async () => {
			await opening
			if (!collection) return
			const target = collection
			// The first load restores saved rows before it reports the network answer.
			const first = !started.has(target)
			started.add(target)
			await (
				first ? target.preload() : target.utils.refetch({ throwOnError: true })
			).catch(() => undefined)
			if (target.status === 'crashed') fallbackFromCrash(target)
			else settle(target)
		})().finally(() => {
			pending = undefined
		})
		return pending
	}
	const subscribeCatalog = (listener: () => void) => {
		listeners.add(listener)
		ensureOpen()
		if (now() - attemptedAt > 30_000) void refetch()
		return () => listeners.delete(listener)
	}
	const readCatalog = async (signal: AbortSignal): Promise<CatalogResult> => {
		signal.throwIfAborted()
		ensureOpen()
		if (!snapshot.books.length && !snapshot.error) await refetch()
		else if (now() - attemptedAt > 30_000) void refetch()
		signal.throwIfAborted()
		return snapshot.books.length || !snapshot.error
			? { ok: true, books: snapshot.books }
			: { ok: false, error: snapshot.error }
	}
	const commitCatalog = async (books: CloudBook[]) => {
		revision += 1
		committedBooks = books
		fresh = books
		outcome = ''
		attemptedAt = now()
		publish({ books, loading: false, error: '' })
		ensureOpen()
		await opening
		if (!collection) return
		await collection.preload().catch(() => undefined)
		const target = collection
		try {
			const stale = [...target.state.keys()].filter(
				(id) => !books.some((book) => book.id === id),
			)
			await target.utils.writeBatch(() => {
				if (stale.length) void target.utils.writeDelete(stale)
				void target.utils.writeUpsert(
					books.map((book, position) => ({ ...book, position })),
				)
			})
			committedBooks = undefined
			publish({ books: visible(target), loading: false, error: '' })
		} catch (error) {
			fallbackFromCrash(target)
			warnPersistence(error)
			publish({ books, loading: false, error: '' })
		}
	}
	const getCatalogDiagnostics = (): CatalogDiagnostics => ({
		storage: catalogStorageState(),
		collectionStatus: collection?.status ?? 'none',
		rows: collection?.state.size ?? 0,
		shown: snapshot.books.length,
		loading: snapshot.loading,
		error: snapshot.error,
		lastAttemptMs: Number.isFinite(attemptedAt) ? now() - attemptedAt : null,
		fallback,
	})
	const reportCatalogDenied = () => {
		outcome = 'auth'
		notifyCatalogDenied()
		publish({ ...snapshot, loading: false, error: 'auth' })
	}
	const reopen = () => {
		const previous = collection
		collection = undefined
		opening = undefined
		if (previous) void previous.cleanup().catch(() => undefined)
		ensureOpen()
	}
	return {
		reopen,
		subscribeCatalog,
		getCatalogSnapshot: () => snapshot,
		getCatalogDiagnostics,
		reloadCatalog: refetch,
		readCatalog,
		commitCatalog,
		reportCatalogDenied,
	}
}

const browserStore =
	typeof window === 'undefined' ? undefined : createCatalogStore()
if (browserStore && typeof window.addEventListener === 'function') {
	window.addEventListener('pageshow', (event) => {
		if (event.persisted) browserStore.reopen()
	})
}
export const subscribeCatalog = (listener: () => void) =>
	browserStore?.subscribeCatalog(listener) ?? (() => undefined)
export const getCatalogSnapshot = () =>
	browserStore?.getCatalogSnapshot() ?? serverCatalogSnapshot
export const catalogDiagnostics = () => browserStore?.getCatalogDiagnostics()
export const reloadCatalog = () =>
	browserStore?.reloadCatalog() ?? Promise.resolve()
export const readCatalog = (signal: AbortSignal) =>
	browserStore?.readCatalog(signal) ??
	Promise.resolve({ ok: false, error: 'offline' } as const)
export const commitCatalog = (books: CloudBook[]) =>
	browserStore?.commitCatalog(books) ?? Promise.resolve()
export const reportCatalogDenied = () => browserStore?.reportCatalogDenied()
