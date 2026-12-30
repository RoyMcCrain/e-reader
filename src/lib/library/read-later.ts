import { notifyCatalogDenied } from '#lib/library/catalog-access'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import { listOfflineSaves } from '#lib/library/offline-books'
import type { OfflineSave } from '#lib/library/offline-books'
import type { CloudBook } from '#lib/library/types'

export interface ReadLaterEntry {
	bookId: string
	savedAt: number
}

export interface ReadLaterSeriesEntry {
	series: string
	savedAt: number
}

export interface ReadLaterState {
	books: ReadLaterEntry[]
	series: ReadLaterSeriesEntry[]
}

export interface SavedBook {
	bookId: string
	name: string
	format: 'epub' | 'zip'
	size: number
	savedAt: number
	local: boolean
	genre?: CloudBook['genre']
	series?: CloudBook['series']
	author?: CloudBook['author']
	authors?: CloudBook['authors']
}

export interface SavedSeries {
	series: string
	savedAt: number
	books: CloudBook[]
}

export interface MergedReadLater {
	books: SavedBook[]
	series: SavedSeries[]
}

type LocalSave = Pick<
	OfflineSave,
	| 'bookId'
	| 'name'
	| 'format'
	| 'size'
	| 'savedAt'
	| 'genre'
	| 'series'
	| 'author'
	| 'authors'
>

type MetadataFields = Pick<CloudBook, 'genre' | 'series' | 'author' | 'authors'>

// Undefined optional fields stay absent instead of being written back as undefined.
export const readLaterMetadata = ({
	genre,
	series,
	author,
	authors,
}: MetadataFields): MetadataFields => ({
	...(genre === undefined ? {} : { genre }),
	...(series === undefined ? {} : { series }),
	...(author === undefined ? {} : { author }),
	...(authors === undefined ? {} : { authors }),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const validId = (value: unknown): value is string =>
	typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)

const validSavedAt = (value: unknown): value is number =>
	Number.isSafeInteger(value) && (value as number) > 0

const parseEntry = (item: unknown): ReadLaterEntry | undefined => {
	if (!isRecord(item)) return undefined
	const { bookId, savedAt } = item
	if (!validId(bookId) || !validSavedAt(savedAt)) return undefined
	return { bookId, savedAt: savedAt as number }
}

const parseSeriesEntry = (item: unknown): ReadLaterSeriesEntry | undefined => {
	if (!isRecord(item)) return undefined
	const { series, savedAt } = item
	const name = parseReadLaterSeriesName(series)
	if (name === undefined || !validSavedAt(savedAt)) return undefined
	return { series: name, savedAt: savedAt as number }
}

// Server rows are Unix seconds; invalid rows are skipped like parseRecency does.
const parseRows = <T>(
	rows: unknown[],
	parse: (item: unknown) => T | undefined,
): T[] => rows.map(parse).filter((entry): entry is T => entry !== undefined)

// The device copy is trusted only when every row is valid.
export const parseCachedReadLaterState = (
	data: unknown,
): ReadLaterState | undefined => {
	if (
		!isRecord(data) ||
		!Array.isArray(data.books) ||
		!Array.isArray(data.series)
	)
		return undefined
	const books = parseRows(data.books, parseEntry)
	const series = parseRows(data.series, parseSeriesEntry)
	if (
		books.length !== data.books.length ||
		series.length !== data.series.length
	)
		return undefined
	return { books, series }
}

// Older servers omit seriesSaves, which reads as no series saves.
const parseState = (data: unknown): ReadLaterState | undefined => {
	if (!isRecord(data) || !Array.isArray(data.saves)) return undefined
	const seriesRows = Array.isArray(data.seriesSaves) ? data.seriesSaves : []
	return {
		books: parseRows(data.saves as unknown[], parseEntry),
		series: parseRows(seriesRows, parseSeriesEntry),
	}
}

// Best-effort: any failure yields undefined so the caller falls back to local saves.
export const listReadLaterState = async (
	signal?: AbortSignal,
): Promise<ReadLaterState | undefined> => {
	try {
		const timeout = AbortSignal.timeout(10000)
		const response = await fetch('/api/read-later', {
			credentials: 'same-origin',
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		})
		if (!response.ok) {
			if (response.status === 401 || response.status === 403)
				notifyCatalogDenied()
			await response.body?.cancel()
			return undefined
		}
		return parseState(await response.json())
	} catch {
		return undefined
	}
}

const writeAt = async (
	path: string,
	method: 'PUT' | 'DELETE',
): Promise<unknown> => {
	const response = await fetch(path, {
		method,
		credentials: 'same-origin',
	})
	if (!response.ok) {
		if (response.status === 401 || response.status === 403)
			notifyCatalogDenied()
		await response.body?.cancel()
		throw new Error(`HTTP ${response.status}`)
	}
	return response.json().catch(() => undefined)
}

const currentSeconds = () => Math.floor(Date.now() / 1000)

const savedBookFrom = (body: unknown, bookId: string): ReadLaterEntry => {
	const saved = isRecord(body) ? parseEntry(body.saved) : undefined
	return saved ?? { bookId, savedAt: currentSeconds() }
}

const savedSeriesFrom = (
	body: unknown,
	series: string,
): ReadLaterSeriesEntry => {
	const saved = isRecord(body) ? parseSeriesEntry(body.saved) : undefined
	return saved ?? { series, savedAt: currentSeconds() }
}

export const saveReadLater = async (bookId: string): Promise<ReadLaterEntry> =>
	savedBookFrom(await writeAt(`/api/read-later/${bookId}`, 'PUT'), bookId)

export const removeReadLater = (bookId: string): Promise<void> =>
	writeAt(`/api/read-later/${bookId}`, 'DELETE').then(() => undefined)

export const saveReadLaterSeries = async (
	series: string,
): Promise<ReadLaterSeriesEntry> =>
	savedSeriesFrom(
		await writeAt(
			`/api/read-later-series/${encodeURIComponent(series)}`,
			'PUT',
		),
		series,
	)

export const removeReadLaterSeries = (series: string): Promise<void> =>
	writeAt(
		`/api/read-later-series/${encodeURIComponent(series)}`,
		'DELETE',
	).then(() => undefined)

const metadataOf = (
	bookId: string,
	books: Map<string, CloudBook>,
	local: Map<string, LocalSave>,
) => {
	const book = books.get(bookId)
	if (book)
		return {
			name: book.name,
			format: book.format,
			size: book.size,
			genre: book.genre,
			series: book.series,
			author: book.author,
			authors: book.authors,
		}
	const save = local.get(bookId)
	if (save)
		return {
			name: save.name,
			format: save.format,
			size: save.size,
			genre: save.genre,
			series: save.series,
			author: save.author,
			authors: save.authors,
		}
	return undefined
}

const newestSavedAt = (local?: LocalSave, remote?: number) =>
	Math.max(local?.savedAt ?? 0, remote ?? 0)

const bookIdIndexes = new WeakMap<CloudBook[], Map<string, CloudBook>>()
const bookIdIndex = (books: CloudBook[]) => {
	let index = bookIdIndexes.get(books)
	if (index === undefined) {
		index = new Map(books.map((book) => [book.id, book]))
		bookIdIndexes.set(books, index)
	}
	return index
}

const seriesIndexes = new WeakMap<CloudBook[], Map<string, CloudBook[]>>()
const seriesIndex = (books: CloudBook[]) => {
	let index = seriesIndexes.get(books)
	if (index === undefined) {
		index = new Map<string, CloudBook[]>()
		for (const book of books) {
			if (book.series === undefined) continue
			const current = index.get(book.series)
			if (current) current.push(book)
			else index.set(book.series, [book])
		}
		seriesIndexes.set(books, index)
	}
	return index
}

// Union of server and device saves. Metadata prefers the book list, then the
// device copy; ids without either are dropped. savedAt is milliseconds.
export const mergeSavedBooks = (
	books: CloudBook[],
	local: LocalSave[],
	remote: ReadLaterEntry[] | undefined,
): SavedBook[] => {
	const bookById = bookIdIndex(books)
	const localById = new Map(local.map((save) => [save.bookId, save]))
	const remoteAt = new Map(
		(remote ?? []).map((entry) => [entry.bookId, entry.savedAt * 1000]),
	)
	const ids = new Set([...localById.keys(), ...remoteAt.keys()])
	const saves: SavedBook[] = []
	for (const bookId of ids) {
		const meta = metadataOf(bookId, bookById, localById)
		if (!meta) continue
		saves.push({
			bookId,
			...meta,
			savedAt: newestSavedAt(localById.get(bookId), remoteAt.get(bookId)),
			local: localById.has(bookId),
		})
	}
	return saves.sort(
		(left, right) =>
			right.savedAt - left.savedAt || left.bookId.localeCompare(right.bookId),
	)
}

// Same order as the bookshelf's series sort: numeric-aware Japanese collation.
let seriesOrder: Intl.Collator | undefined
const compareSeriesNames = (left: string, right: string) => {
	seriesOrder ??= new Intl.Collator('ja', {
		numeric: true,
		sensitivity: 'base',
	})
	return seriesOrder.compare(left, right)
}

// Series saves attach the current books with the exact series name. Saves whose
// series has no current book are dropped. savedAt is milliseconds.
export const mergeSavedSeries = (
	books: CloudBook[],
	remote: ReadLaterSeriesEntry[],
): SavedSeries[] => {
	const booksBySeries = seriesIndex(books)
	return remote
		.flatMap((entry) => {
			const current = booksBySeries.get(entry.series)
			if (!current) return []
			return [
				{
					series: entry.series,
					savedAt: entry.savedAt * 1000,
					books: current,
				},
			]
		})
		.sort(
			(left, right) =>
				right.savedAt - left.savedAt ||
				compareSeriesNames(left.series, right.series),
		)
}

// Raw sources with no book list: device metadata (no Blob) and the server state.
export interface ReadLaterSources {
	local: LocalSave[]
	remote: ReadLaterState | undefined
}

export const listLocalReadLater = async (): Promise<LocalSave[]> =>
	(await listOfflineSaves()).map((save) => ({
		bookId: save.bookId,
		name: save.name,
		format: save.format,
		size: save.size,
		savedAt: save.savedAt,
		...readLaterMetadata(save),
	}))

// Pure merge of the latest book list with raw sources; never reads storage or the network.
export const mergeReadLater = (
	books: CloudBook[],
	sources: ReadLaterSources,
): MergedReadLater => ({
	books: mergeSavedBooks(books, sources.local, sources.remote?.books),
	series: mergeSavedSeries(books, sources.remote?.series ?? []),
})
