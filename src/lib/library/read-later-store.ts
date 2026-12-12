import { downloadBookFile } from '#lib/library/book-file'
import { removeOfflineBook, saveOfflineBook } from '#lib/library/offline-books'
import {
	loadReadLaterSources,
	removeReadLater,
	removeReadLaterSeries,
	saveReadLater,
	saveReadLaterSeries,
} from '#lib/library/read-later'
import type {
	ReadLaterEntry,
	ReadLaterSeriesEntry,
	ReadLaterSources,
} from '#lib/library/read-later'
import type { CloudBook } from '#lib/library/types'

export type BookMutationResult =
	| 'saved'
	| 'removed'
	| 'partial'
	| 'failed'
	| 'superseded'
export type SeriesMutationResult = 'saved' | 'removed' | 'failed' | 'superseded'

export interface ReadLaterSnapshot {
	sources: ReadLaterSources | undefined
	loading: boolean
}

type BookForSave = Pick<CloudBook, 'id' | 'name' | 'format' | 'size'>
type LocalEntry = ReadLaterSources['local'][number]

interface PendingBook {
	intent: 'save' | 'remove'
	bookId: string
	version: number
	savedAt: number
	book?: BookForSave
}

interface PendingSeries {
	intent: 'save' | 'remove'
	series: string
	version: number
	savedAt: number
}

export interface ReadLaterStoreDeps {
	loadSources: typeof loadReadLaterSources
	saveRemote: typeof saveReadLater
	removeRemote: typeof removeReadLater
	saveSeriesRemote: typeof saveReadLaterSeries
	removeSeriesRemote: typeof removeReadLaterSeries
	download: typeof downloadBookFile
	saveLocal: typeof saveOfflineBook
	removeLocal: typeof removeOfflineBook
	now: () => number
}

const freshMs = 30_000
const emptySources = (): ReadLaterSources => ({ local: [], remote: undefined })

const upsertBy = <T>(items: T[], item: T, key: (value: T) => string) => [
	item,
	...items.filter((current) => key(current) !== key(item)),
]

const upsertLocal = (
	sources: ReadLaterSources | undefined,
	entry: LocalEntry,
): ReadLaterSources => ({
	local: upsertBy(sources?.local ?? [], entry, (save) => save.bookId),
	remote: sources?.remote,
})

const upsertRemoteBook = (
	sources: ReadLaterSources | undefined,
	entry: ReadLaterEntry,
): ReadLaterSources => {
	const remote = sources?.remote ?? { books: [], series: [] }
	return {
		local: sources?.local ?? [],
		remote: {
			...remote,
			books: upsertBy(remote.books, entry, (save) => save.bookId),
		},
	}
}

const upsertRemoteSeries = (
	sources: ReadLaterSources | undefined,
	entry: ReadLaterSeriesEntry,
): ReadLaterSources => {
	const remote = sources?.remote ?? { books: [], series: [] }
	return {
		local: sources?.local ?? [],
		remote: {
			...remote,
			series: upsertBy(remote.series, entry, (save) => save.series),
		},
	}
}

const removeLocalBook = (
	sources: ReadLaterSources | undefined,
	bookId: string,
): ReadLaterSources => ({
	local: (sources?.local ?? []).filter((save) => save.bookId !== bookId),
	remote: sources?.remote,
})

const removeRemoteBook = (
	sources: ReadLaterSources | undefined,
	bookId: string,
): ReadLaterSources => ({
	local: sources?.local ?? [],
	remote: sources?.remote
		? {
				...sources.remote,
				books: sources.remote.books.filter((save) => save.bookId !== bookId),
			}
		: undefined,
})

const removeRemoteSeries = (
	sources: ReadLaterSources | undefined,
	series: string,
): ReadLaterSources => ({
	local: sources?.local ?? [],
	remote: sources?.remote
		? {
				...sources.remote,
				series: sources.remote.series.filter((save) => save.series !== series),
			}
		: undefined,
})

const applyPending = (
	base: ReadLaterSources | undefined,
	books: ReadonlyMap<string, PendingBook>,
	series: ReadonlyMap<string, PendingSeries>,
): ReadLaterSources | undefined => {
	if (!base && books.size === 0 && series.size === 0) return undefined
	const sources = base ?? emptySources()
	let local = sources.local
	let remoteBooks = sources.remote?.books
	let remoteSeries = sources.remote?.series
	let needsRemote = sources.remote !== undefined
	for (const pending of books.values()) {
		local = local.filter((save) => save.bookId !== pending.bookId)
		if (remoteBooks)
			remoteBooks = remoteBooks.filter((save) => save.bookId !== pending.bookId)
		if (pending.intent === 'save' && pending.book)
			local = [
				{
					bookId: pending.book.id,
					name: pending.book.name,
					format: pending.book.format,
					size: pending.book.size,
					savedAt: pending.savedAt,
				},
				...local,
			]
	}
	for (const pending of series.values()) {
		if (remoteSeries)
			remoteSeries = remoteSeries.filter(
				(save) => save.series !== pending.series,
			)
		if (pending.intent === 'save') {
			needsRemote = true
			remoteSeries = [
				{ series: pending.series, savedAt: pending.savedAt },
				...(remoteSeries ?? []),
			]
		}
	}
	return {
		local,
		remote: needsRemote
			? { books: remoteBooks ?? [], series: remoteSeries ?? [] }
			: undefined,
	}
}

const defaultDeps: ReadLaterStoreDeps = {
	loadSources: loadReadLaterSources,
	saveRemote: saveReadLater,
	removeRemote: removeReadLater,
	saveSeriesRemote: saveReadLaterSeries,
	removeSeriesRemote: removeReadLaterSeries,
	download: downloadBookFile,
	saveLocal: saveOfflineBook,
	removeLocal: removeOfflineBook,
	now: () => Date.now(),
}

export const createReadLaterStore = (deps = defaultDeps) => {
	let committed: ReadLaterSources | undefined
	let mutationRevision = 0
	let denialRevision = 0
	let loadedAt = 0
	let loading: Promise<void> | undefined
	const listeners = new Set<() => void>()
	const pendingBooks = new Map<string, PendingBook>()
	const pendingSeries = new Map<string, PendingSeries>()
	const queues = new Map<string, Promise<unknown>>()
	const activeDownloads = new Map<string, AbortController>()
	let snapshot: ReadLaterSnapshot = { sources: undefined, loading: false }

	const publish = () => {
		snapshot = {
			sources: applyPending(committed, pendingBooks, pendingSeries),
			loading: loading !== undefined,
		}
		for (const listener of [...listeners]) listener()
	}

	const load = (force = false): Promise<void> => {
		if (loading) return loading
		if (!force && committed !== undefined && deps.now() - loadedAt < freshMs)
			return Promise.resolve()
		const mutationRevisionAtStart = mutationRevision
		const denialRevisionAtStart = denialRevision
		let mutationStale = false
		const task = deps
			.loadSources()
			.then(
				(sources) => {
					// A mutation invalidates the whole read; a denial only requires dropping remote rows.
					const mutated = mutationRevisionAtStart !== mutationRevision
					const denied = denialRevisionAtStart !== denialRevision
					if (mutated) mutationStale = true
					else {
						committed = denied ? { ...sources, remote: undefined } : sources
						if (!denied) loadedAt = deps.now()
					}
				},
				() => undefined,
			)
			.then(() => {
				loading = undefined
				publish()
				if (mutationStale) void load(true)
			})
		loading = task
		publish()
		return task
	}

	const enqueue = <T>(key: string, job: () => Promise<T>): Promise<T> => {
		const previous = queues.get(key) ?? Promise.resolve()
		const next = previous.catch(() => undefined).then(job)
		queues.set(key, next)
		const cleanup = () => {
			if (queues.get(key) === next) queues.delete(key)
		}
		void next.then(cleanup, cleanup)
		return next
	}

	const nextVersion = (versions: Map<string, number>, key: string) => {
		const version = (versions.get(key) ?? 0) + 1
		versions.set(key, version)
		return version
	}
	const bookVersions = new Map<string, number>()
	const seriesVersions = new Map<string, number>()

	const updateCommitted = (sources: ReadLaterSources) => {
		committed = sources
		mutationRevision += 1
		publish()
	}

	const clearRemote = () => {
		committed = committed ? { ...committed, remote: undefined } : undefined
		loadedAt = 0
		denialRevision += 1
		publish()
	}

	const settlePendingBook = (bookId: string, version: number) => {
		if (pendingBooks.get(bookId)?.version !== version) return false
		pendingBooks.delete(bookId)
		publish()
		return true
	}

	const settlePendingSeries = (series: string, version: number) => {
		if (pendingSeries.get(series)?.version !== version) return false
		pendingSeries.delete(series)
		publish()
		return true
	}

	const saveBook = (book: BookForSave): Promise<BookMutationResult> => {
		const version = nextVersion(bookVersions, book.id)
		activeDownloads.get(book.id)?.abort()
		pendingBooks.set(book.id, {
			intent: 'save',
			bookId: book.id,
			version,
			savedAt: deps.now(),
			book,
		})
		publish()
		return enqueue(`book:${book.id}`, async (): Promise<BookMutationResult> => {
			const pending = pendingBooks.get(book.id)
			if (!pending || pending.version !== version) return 'superseded'
			const controller = new AbortController()
			activeDownloads.set(book.id, controller)
			const remoteTask = deps.saveRemote(book.id).then(
				(entry) => ({ entry }),
				() => ({ entry: undefined }),
			)
			const localTask = deps
				.download(book, controller.signal)
				.then((file) => deps.saveLocal(book, file))
				.then(
					() => ({ savedAt: deps.now(), failed: false }),
					() => ({ savedAt: 0, failed: true }),
				)
			const [remote, local] = await Promise.all([remoteTask, localTask])
			if (activeDownloads.get(book.id) === controller)
				activeDownloads.delete(book.id)
			if (remote.entry) {
				updateCommitted(upsertRemoteBook(committed, remote.entry))
			}
			if (local.savedAt) {
				updateCommitted(
					upsertLocal(committed, {
						bookId: book.id,
						name: book.name,
						format: book.format,
						size: book.size,
						savedAt: local.savedAt,
					}),
				)
			}
			if (!settlePendingBook(book.id, version)) return 'superseded'
			if (local.failed) return remote.entry ? 'partial' : 'failed'
			return 'saved'
		})
	}

	const removeBook = (bookId: string): Promise<BookMutationResult> => {
		const version = nextVersion(bookVersions, bookId)
		activeDownloads.get(bookId)?.abort()
		pendingBooks.set(bookId, {
			intent: 'remove',
			bookId,
			version,
			savedAt: deps.now(),
		})
		publish()
		return enqueue(`book:${bookId}`, async (): Promise<BookMutationResult> => {
			const pending = pendingBooks.get(bookId)
			if (!pending || pending.version !== version) return 'superseded'
			try {
				await deps.removeRemote(bookId)
			} catch {
				if (!settlePendingBook(bookId, version)) return 'superseded'
				return 'failed'
			}
			updateCommitted(removeRemoteBook(committed, bookId))
			let localFailed = false
			try {
				await deps.removeLocal(bookId)
				updateCommitted(removeLocalBook(committed, bookId))
			} catch {
				localFailed = true
			}
			if (!settlePendingBook(bookId, version)) return 'superseded'
			return localFailed ? 'partial' : 'removed'
		})
	}

	const mutateSeries = (
		series: string,
		intent: 'save' | 'remove',
	): Promise<SeriesMutationResult> => {
		const version = nextVersion(seriesVersions, series)
		pendingSeries.set(series, {
			intent,
			series,
			version,
			savedAt: Math.floor(deps.now() / 1000),
		})
		publish()
		return enqueue(
			`series:${series}`,
			async (): Promise<SeriesMutationResult> => {
				const pending = pendingSeries.get(series)
				if (!pending || pending.version !== version) return 'superseded'
				try {
					if (intent === 'save') {
						const saved = await deps.saveSeriesRemote(series)
						updateCommitted(upsertRemoteSeries(committed, saved))
					} else {
						await deps.removeSeriesRemote(series)
						updateCommitted(removeRemoteSeries(committed, series))
					}
				} catch {
					if (!settlePendingSeries(series, version)) return 'superseded'
					return 'failed'
				}
				if (!settlePendingSeries(series, version)) return 'superseded'
				return intent === 'save' ? 'saved' : 'removed'
			},
		)
	}

	return {
		subscribe: (listener: () => void) => {
			listeners.add(listener)
			void load()
			return () => {
				listeners.delete(listener)
			}
		},
		getSnapshot: () => snapshot,
		reload: () => load(true),
		clearRemote,
		saveBook,
		removeBook,
		saveSeries: (series: string) => mutateSeries(series, 'save'),
		removeSeries: (series: string) => mutateSeries(series, 'remove'),
	}
}

export const readLaterStore = createReadLaterStore()
