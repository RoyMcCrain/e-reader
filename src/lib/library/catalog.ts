import { startTiming } from '#lib/performance'
import { isRecord } from '#lib/record.ts'

import { notifyCatalogDenied } from './catalog-access'
import {
	createMemoryCatalogCollection,
	openCatalogCollection,
	readCatalogValidatorHint,
	writeCatalogValidatorHint,
} from './catalog-db'
import { catalogStorageState } from './catalog-db'
import type {
	CatalogCollection,
	CatalogQueryResult,
	CatalogStorageState,
	StoredBook,
} from './catalog-db'
import { sameBooksInOrder, validCloudBook } from './cloud-book'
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
	retrying: boolean
}

type Dependencies = {
	fetch: typeof fetch
	now: () => number
	openPersistence: (
		query: (
			signal: AbortSignal,
			validator?: string,
		) => Promise<CatalogQueryResult>,
		timeoutMs?: number,
	) => Promise<CatalogCollection>
	schedule: (run: () => void, delayMs: number) => () => void
}

export const booksFromResponse = (value: unknown): CloudBook[] => {
	if (!isRecord(value) || !Array.isArray(value.books))
		throw new Error('Invalid book list response')
	return value.books.filter(validCloudBook)
}
export const strictBooksFromResponse = (
	value: unknown,
): CloudBook[] | undefined => {
	if (!isRecord(value) || !Array.isArray(value.books)) return undefined
	return value.books.every(validCloudBook) ? value.books : undefined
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
const plainBooks = new WeakMap<StoredBook, CloudBook>()
const plainBook = (stored: StoredBook): CloudBook => {
	const cached = plainBooks.get(stored)
	if (cached) return cached
	const book = Object.fromEntries(
		Object.entries(stored).filter(
			([key]) => !key.startsWith('$') && key !== 'position',
		),
	) as CloudBook
	plainBooks.set(stored, book)
	return book
}
const withPosition = (book: CloudBook, position: number): StoredBook => {
	const stored = { ...book, position }
	plainBooks.set(stored, book)
	return stored
}

// Unsupported browsers and a missing module do not change while the page lives.
const retryable = (error: unknown) => {
	const reason =
		error && typeof error === 'object' && 'reason' in error
			? error.reason
			: undefined
	return reason !== 'unsupported' && reason !== 'import'
}

export const createCatalogStore = (
	dependencies: Partial<Dependencies> = {},
) => {
	const fetcher = dependencies.fetch ?? fetch
	const now = dependencies.now ?? Date.now
	const openPersistence = dependencies.openPersistence ?? openCatalogCollection
	const schedule =
		dependencies.schedule ??
		((run, delay) => {
			const timer = setTimeout(run, delay)
			return () => clearTimeout(timer)
		})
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
	let retryCancel: (() => void) | undefined
	let retryDelay = 5000
	let retrying = false
	const listeners = new Set<() => void>()
	const publish = (next: CatalogSnapshot) => {
		if (
			snapshot.books === next.books &&
			snapshot.loading === next.loading &&
			snapshot.error === next.error
		)
			return
		snapshot = next
		for (const listener of listeners) listener()
	}
	const warnPersistence = (error?: unknown) => {
		if (persistenceWarned) return
		persistenceWarned = true
		console.warn('Catalog persistence unavailable', error)
	}
	const rowsCache = new WeakMap<
		CatalogCollection,
		{ revision: number; books: CloudBook[] }
	>()
	const rows = (target: CatalogCollection): CloudBook[] => {
		const revision = target.revision
		const cached = rowsCache.get(target)
		if (cached?.revision === revision) return cached.books
		const books = [...target.state.values()]
			.sort((left, right) => left.position - right.position)
			.map(plainBook)
		rowsCache.set(target, { revision, books })
		return books
	}
	// The newest server list is shown at once; storage catches up after it has opened and restored.
	let fresh: CloudBook[] | undefined
	const visible = (target: CatalogCollection) => {
		const stored = rows(target)
		if (fresh && sameBooksInOrder(stored, fresh)) fresh = undefined
		const next = fresh ?? stored
		const current = snapshot.books
		return next !== current && sameBooksInOrder(next, current) ? current : next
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
	const positionedRows = (target: CatalogCollection) =>
		[...target.state.values()].sort(
			(left, right) => left.position - right.position,
		)
	const request = async (
		signal?: AbortSignal,
		storedValidator?: string,
		skipValidator = false,
	): Promise<CatalogQueryResult> => {
		const startedRevision = revision
		const fail = (error: CatalogError) => {
			if (startedRevision === revision) report(error)
			return new Error(error)
		}
		const done = startTiming('catalog.fetch')
		const validator = skipValidator ? undefined : storedValidator
		let response: Response
		try {
			response = await fetcher('/api/books', {
				credentials: 'same-origin',
				cache: 'no-store',
				headers: validator ? { 'If-None-Match': validator } : undefined,
				signal,
			})
		} catch (error) {
			if (signal?.aborted) throw error
			throw fail('offline')
		}
		if (response.status === 304 && validator) {
			await response.body?.cancel().catch(() => undefined)
			const target = collection
			const stored = target ? positionedRows(target) : []
			if (stored.length && target) {
				done()
				if (startedRevision !== revision)
					return currentCommit()?.map(withPosition) ?? stored
				const books = rows(target)
				fresh = books
				outcome = ''
				publish({ books, loading: false, error: '' })
				return { rows: stored, validator, unchanged: true }
			}
			// The validator is only useful while its saved rows are available.
			writeCatalogValidatorHint(false)
			return request(signal, undefined, true)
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
		done()
		// A commit landed while this request was in flight; its list wins.
		if (startedRevision !== revision)
			return (
				currentCommit()?.map(withPosition) ??
				(collection ? [...collection.state.values()] : [])
			)
		fresh = books
		outcome = ''
		publish({ books, loading: false, error: '' })
		return {
			rows: books.map(withPosition),
			validator: response.headers.get('ETag') ?? undefined,
		}
	}
	// Without a validator the first request starts while storage is still opening.
	// With one, preload restores the rows it validates before the conditional request.
	let early: Promise<CatalogQueryResult> | undefined
	const requestEarly = () => {
		if (collection || early || readCatalogValidatorHint()) return
		early = request()
		early.catch(() => undefined)
	}
	const query = (
		signal: AbortSignal,
		validator?: string,
	): Promise<CatalogQueryResult> => {
		const queuedBooks = currentCommit()
		if (queuedBooks) return Promise.resolve(queuedBooks.map(withPosition))
		const started = early
		early = undefined
		return started ?? request(signal, validator)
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
							void replacement.utils.writeUpsert(retained.map(withPosition))
						})
						.catch(() => undefined)
				}
				publish({ ...snapshot, error: savedError })
			},
		)
	}
	const scheduleRetry = () => {
		if (retryCancel) return
		retrying = true
		const delay = retryDelay
		retryDelay = Math.min(retryDelay * 2, 30_000)
		retryCancel = schedule(() => {
			retryCancel = undefined
			void retryOpen()
		}, delay)
	}
	// Replaces every stored row with the given list in one batch.
	const writeList = async (target: CatalogCollection, books: CloudBook[]) => {
		// Direct writes need a ready collection; restoring saved rows makes it ready.
		await target.preload().catch(() => undefined)
		const kept = new Set(books.map((book) => book.id))
		const stale = [...target.state.keys()].filter((id) => !kept.has(id))
		await target.utils.writeBatch(() => {
			if (stale.length) void target.utils.writeDelete(stale)
			if (books.length) void target.utils.writeUpsert(books.map(withPosition))
		})
	}
	// Storage opened late: the list already on screen moves into it, so nothing flickers
	// and the next launch restores it. Stored rows that are older lose to the shown list.
	const adoptPersisted = async (replacement: CatalogCollection) => {
		const previous = collection
		const shown = snapshot.books
		const startedRevision = revision
		// While this is set the collection answers its own load with the shown list
		// instead of a second network request.
		if (shown.length) committedBooks ??= shown
		try {
			if (shown.length) await writeList(replacement, shown)
			else await replacement.preload().catch(() => undefined)
		} finally {
			if (startedRevision === revision && committedBooks === shown)
				committedBooks = undefined
		}
		// A commit landed during the switch: it wins over what was shown before it.
		if (startedRevision !== revision)
			await writeList(replacement, snapshot.books)
		started.add(replacement)
		installCollection(replacement)
		settle(replacement)
		if (previous) void previous.cleanup().catch(() => undefined)
	}
	const retryOpen = async () => {
		let replacement: CatalogCollection
		try {
			replacement = await openPersistence(query, 30_000)
		} catch {
			scheduleRetry()
			return
		}
		try {
			await adoptPersisted(replacement)
			retrying = false
			retryDelay = 5000
			fallback = ''
		} catch (error) {
			// The list keeps working from memory; the opened storage is released again.
			warnPersistence(error)
			void replacement.cleanup().catch(() => undefined)
			scheduleRetry()
		}
	}
	const ensureOpen = () => {
		if (opening) return
		opening = openPersistence(query)
			.then(installCollection)
			.catch((error: unknown) => {
				fallback = 'open-rejected'
				warnPersistence(error)
				installCollection(createMemoryCatalogCollection(query))
				// Another tab holding the database, or a slow device: worth trying again.
				if (retryable(error)) scheduleRetry()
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
		const target = collection
		try {
			await writeList(target, books)
			// A newer commit owns the queue; only the latest one clears it.
			if (committedBooks === books) committedBooks = undefined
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
		retrying,
	})
	const reportCatalogDenied = () => {
		outcome = 'auth'
		notifyCatalogDenied()
		publish({ ...snapshot, loading: false, error: 'auth' })
	}
	const reopen = () => {
		retryCancel?.()
		retryCancel = undefined
		retrying = false
		retryDelay = 5000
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
