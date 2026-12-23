import { QueryClient } from '@tanstack/query-core'

import { downloadBookFile } from '#lib/library/book-file'
import { pinCover, unpinCover } from '#lib/library/cover-cache'
import {
	readCachedReadLater,
	writeCachedReadLater,
} from '#lib/library/device-cache'
import { removeOfflineBook, saveOfflineBook } from '#lib/library/offline-books'
import {
	listLocalReadLater,
	listReadLaterState,
	removeReadLater,
	removeReadLaterSeries,
	saveReadLater,
	saveReadLaterSeries,
} from '#lib/library/read-later'
import type {
	ReadLaterEntry,
	ReadLaterSeriesEntry,
	ReadLaterSources,
	ReadLaterState,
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
	ready: boolean
}

type BookForSave = Pick<
	CloudBook,
	'id' | 'name' | 'format' | 'size' | 'genre' | 'series' | 'author' | 'authors'
>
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
	loadRemote: (signal: AbortSignal) => Promise<ReadLaterState>
	loadCachedRemote: () => ReadLaterState | undefined
	saveCachedRemote: (state: ReadLaterState) => void
	loadLocal: () => Promise<LocalEntry[]>
	saveRemote: typeof saveReadLater
	removeRemote: typeof removeReadLater
	saveSeriesRemote: typeof saveReadLaterSeries
	removeSeriesRemote: typeof removeReadLaterSeries
	download: typeof downloadBookFile
	saveLocal: typeof saveOfflineBook
	removeLocal: typeof removeOfflineBook
	now: () => number
	pinCover: (bookId: string) => Promise<void>
	unpinCover: (bookId: string) => Promise<void>
}

const freshMs = 30_000
const remoteKey = ['read-later', 'remote'] as const
const localKey = ['read-later', 'local'] as const

const upsertBy = <T>(items: T[], item: T, key: (value: T) => string) => [
	item,
	...items.filter((current) => key(current) !== key(item)),
]

const upsertRemoteBook = (
	state: ReadLaterState | undefined,
	entry: ReadLaterEntry,
): ReadLaterState => ({
	books: upsertBy(state?.books ?? [], entry, (save) => save.bookId),
	series: state?.series ?? [],
})

const upsertRemoteSeries = (
	state: ReadLaterState | undefined,
	entry: ReadLaterSeriesEntry,
): ReadLaterState => ({
	books: state?.books ?? [],
	series: upsertBy(state?.series ?? [], entry, (save) => save.series),
})

const withoutRemoteBook = (
	state: ReadLaterState | undefined,
	bookId: string,
): ReadLaterState | undefined =>
	state
		? {
				...state,
				books: state.books.filter((save) => save.bookId !== bookId),
			}
		: undefined

const withoutRemoteSeries = (
	state: ReadLaterState | undefined,
	series: string,
): ReadLaterState | undefined =>
	state
		? {
				...state,
				series: state.series.filter((save) => save.series !== series),
			}
		: undefined

const emptySources = (): ReadLaterSources => ({ local: [], remote: undefined })

const localEntryOf = (book: BookForSave, savedAt: number): LocalEntry => ({
	bookId: book.id,
	name: book.name,
	format: book.format,
	size: book.size,
	savedAt,
	...(book.genre === undefined ? {} : { genre: book.genre }),
	...(book.series === undefined ? {} : { series: book.series }),
	...(book.author === undefined ? {} : { author: book.author }),
	...(book.authors === undefined ? {} : { authors: book.authors }),
})

const applyPendingBooks = (
	sources: ReadLaterSources,
	books: ReadonlyMap<string, PendingBook>,
) => {
	let local = sources.local
	let remoteBooks = sources.remote?.books
	for (const pending of books.values()) {
		local = local.filter((save) => save.bookId !== pending.bookId)
		remoteBooks = remoteBooks?.filter((save) => save.bookId !== pending.bookId)
		if (pending.intent === 'save' && pending.book)
			local = [localEntryOf(pending.book, pending.savedAt), ...local]
	}
	return { local, remoteBooks }
}

const applyPendingSeries = (
	sources: ReadLaterSources,
	series: ReadonlyMap<string, PendingSeries>,
) => {
	let remoteSeries = sources.remote?.series
	for (const pending of series.values()) {
		remoteSeries = remoteSeries?.filter(
			(save) => save.series !== pending.series,
		)
		if (pending.intent === 'save')
			remoteSeries = [
				{ series: pending.series, savedAt: pending.savedAt },
				...(remoteSeries ?? []),
			]
	}
	return remoteSeries
}

const applyPending = (
	base: ReadLaterSources | undefined,
	books: ReadonlyMap<string, PendingBook>,
	series: ReadonlyMap<string, PendingSeries>,
): ReadLaterSources | undefined => {
	if (!base && books.size === 0 && series.size === 0) return undefined
	const sources = base ?? emptySources()
	const { local, remoteBooks = [] } = applyPendingBooks(sources, books)
	const remoteSeries = applyPendingSeries(sources, series)
	// A pending series save creates the remote side before it has loaded.
	const needsRemote =
		sources.remote !== undefined ||
		[...series.values()].some((pending) => pending.intent === 'save')
	const remote = { books: remoteBooks, series: remoteSeries ?? [] }
	return { local, remote: needsRemote ? remote : undefined }
}

const loadRemoteState = async (signal: AbortSignal) => {
	const state = await listReadLaterState(signal)
	if (!state) throw new Error('read-later unavailable')
	return state
}

const defaultDeps: ReadLaterStoreDeps = {
	loadRemote: loadRemoteState,
	loadCachedRemote: readCachedReadLater,
	saveCachedRemote: writeCachedReadLater,
	loadLocal: listLocalReadLater,
	saveRemote: saveReadLater,
	removeRemote: removeReadLater,
	saveSeriesRemote: saveReadLaterSeries,
	removeSeriesRemote: removeReadLaterSeries,
	download: downloadBookFile,
	saveLocal: saveOfflineBook,
	removeLocal: removeOfflineBook,
	pinCover,
	unpinCover,
	now: () => Date.now(),
}

export const createReadLaterStore = (deps = defaultDeps) => {
	const client = new QueryClient()
	const listeners = new Set<() => void>()
	const pendingBooks = new Map<string, PendingBook>()
	const pendingSeries = new Map<string, PendingSeries>()
	const queues = new Map<string, Promise<unknown>>()
	const activeDownloads = new Map<string, AbortController>()
	let ready = false
	let snapshot: ReadLaterSnapshot = { sources: undefined, ready }

	const cachedSources = () => {
		const local = client.getQueryData<LocalEntry[]>(localKey)
		const remote = client.getQueryData<ReadLaterState>(remoteKey)
		if (local === undefined && remote === undefined) return undefined
		return { local: local ?? [], remote }
	}

	const publish = () => {
		snapshot = {
			sources: applyPending(cachedSources(), pendingBooks, pendingSeries),
			ready,
		}
		for (const listener of [...listeners]) listener()
	}
	client.getQueryCache().subscribe(publish)

	let cachedSeeded = false
	let remoteSettled = false
	let localSettled = false

	const fetchRemote = async (force = false) => {
		if (force)
			void client.invalidateQueries({
				queryKey: remoteKey,
				refetchType: 'none',
			})
		await client.fetchQuery({
			queryKey: remoteKey,
			queryFn: ({ signal }) => deps.loadRemote(signal),
			staleTime: freshMs,
			gcTime: Infinity,
			networkMode: 'always',
		})
		// Saves what the list holds now: a change committed meanwhile must not be
		// replaced on the device by this older answer.
		const state = client.getQueryData<ReadLaterState>(remoteKey)
		if (state) deps.saveCachedRemote(state)
	}

	const fetchLocal = async (force = false) => {
		if (force)
			void client.invalidateQueries({
				queryKey: localKey,
				refetchType: 'none',
			})
		await client.fetchQuery({
			queryKey: localKey,
			queryFn: () => deps.loadLocal(),
			staleTime: Infinity,
			gcTime: Infinity,
			networkMode: 'always',
		})
	}

	const load = (force = false): Promise<void> => {
		if (client.getQueryData<ReadLaterState>(remoteKey) === undefined) {
			const cached = deps.loadCachedRemote()
			if (cached) {
				client.setQueryData(remoteKey, cached, { updatedAt: 0 })
				cachedSeeded = true
			}
		}
		const remote = fetchRemote(force)
			.catch(() => undefined)
			.then(() => {
				remoteSettled = true
				if (localSettled) ready = true
				publish()
			})
		const local = fetchLocal(force)
			.catch(() => undefined)
			.then(() => {
				localSettled = true
				if (remoteSettled || cachedSeeded) ready = true
				publish()
			})
		return Promise.all([remote, local]).then(() => undefined)
	}

	const isFetching = (queryKey: typeof remoteKey | typeof localKey) =>
		client.getQueryCache().find({ queryKey })?.state.fetchStatus === 'fetching'

	const commitRemote = async (
		update: (current: ReadLaterState | undefined) => ReadLaterState | undefined,
	) => {
		const wasFetching = isFetching(remoteKey)
		if (wasFetching) await client.cancelQueries({ queryKey: remoteKey })
		const state = update(client.getQueryData<ReadLaterState>(remoteKey))
		client.setQueryData(remoteKey, state)
		if (state) deps.saveCachedRemote(state)
		if (wasFetching) void fetchRemote(true).catch(() => undefined)
	}

	const commitLocal = async (
		update: (current: LocalEntry[] | undefined) => LocalEntry[] | undefined,
	) => {
		const wasFetching = isFetching(localKey)
		if (wasFetching) await client.cancelQueries({ queryKey: localKey })
		client.setQueryData(localKey, update)
		if (wasFetching) void fetchLocal(true).catch(() => undefined)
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
			const remoteEntry = remote.entry
			if (remoteEntry)
				await commitRemote((current) => upsertRemoteBook(current, remoteEntry))
			if (local.savedAt) {
				await commitLocal((current) =>
					upsertBy(
						current ?? [],
						localEntryOf(book, local.savedAt),
						(save) => save.bookId,
					),
				)
				if (!controller.signal.aborted)
					await deps.pinCover(book.id).catch(() => undefined)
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
			await commitRemote((current) => withoutRemoteBook(current, bookId))
			let localFailed = false
			try {
				await deps.removeLocal(bookId)
				await commitLocal((current) =>
					(current ?? []).filter((save) => save.bookId !== bookId),
				)
				// The file is already gone, so a failed unpin must not keep the entry listed.
				await deps.unpinCover(bookId)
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
						await commitRemote((current) => upsertRemoteSeries(current, saved))
					} else {
						await deps.removeSeriesRemote(series)
						await commitRemote((current) =>
							withoutRemoteSeries(current, series),
						)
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
		saveBook,
		removeBook,
		saveSeries: (series: string) => mutateSeries(series, 'save'),
		removeSeries: (series: string) => mutateSeries(series, 'remove'),
	}
}

export const readLaterStore = createReadLaterStore()
