import { parseBookGenre } from './genres.ts'
import type { GenreFilter } from './genres.ts'
import { parseAuthorList, parseAuthorName } from './metadata.ts'
import { statusOf } from './reading-status.ts'
import type { ReadingStatuses, StatusFilter } from './reading-status.ts'
import type { CloudBook } from './types.ts'

export type BookSort = 'series' | 'newest' | 'title'
export interface BookFilters {
	query: string
	format: 'all' | 'epub' | 'zip'
	genre?: GenreFilter
	status?: StatusFilter
	statuses?: ReadingStatuses
}

let titleCollator: Intl.Collator | undefined
const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
// Reading order uses the kana when set; the display name only breaks equal readings.
const titleKey = (book: CloudBook) => book.nameKana ?? book.name
const compareSeries = (left: string, right: string) => {
	titleCollator ??= new Intl.Collator('ja', {
		numeric: true,
		sensitivity: 'base',
	})
	return titleCollator.compare(left, right)
}
const compareTitle = (left: CloudBook, right: CloudBook) =>
	compareSeries(titleKey(left), titleKey(right)) ||
	compareSeries(left.name, right.name) ||
	left.id.localeCompare(right.id)
// Both books must have a series. Equal readings must not merge different series,
// so the series name breaks ties.
const compareSeriesName = (left: CloudBook, right: CloudBook) =>
	compareSeries(
		left.seriesKana ?? left.series ?? '',
		right.seriesKana ?? right.series ?? '',
	) || compareSeries(left.series ?? '', right.series ?? '')
const compareSeriesBooks = (left: CloudBook, right: CloudBook) => {
	if (left.series === undefined && right.series !== undefined) return 1
	if (right.series === undefined && left.series !== undefined) return -1
	if (left.series !== undefined && right.series !== undefined) {
		const seriesOrder = compareSeriesName(left, right)
		if (seriesOrder) return seriesOrder
	}
	return compareTitle(left, right)
}

const comparators = {
	title: compareTitle,
	series: compareSeriesBooks,
} satisfies Record<Exclude<BookSort, 'newest'>, typeof compareTitle>

// Books without a supported genre count as unclassified.
export const matchesGenre = (book: CloudBook, genre: GenreFilter = 'all') => {
	if (genre === 'all') return true
	const bookGenre = parseBookGenre(book.genre)
	if (genre === 'unclassified') return bookGenre === undefined
	return bookGenre === genre
}

const bookAuthors = (book: CloudBook) => {
	const author = parseAuthorName(book.author)
	return [
		...(author === undefined ? [] : [author]),
		...parseAuthorList(book.authors),
	]
}

const searchFieldCache = new WeakMap<CloudBook, readonly string[]>()
const searchFields = (
	book: CloudBook,
	normalizeField: (value: string) => string,
) => {
	let fields = searchFieldCache.get(book)
	if (fields === undefined) {
		fields = [
			book.name,
			book.nameKana ?? '',
			book.series ?? '',
			book.seriesKana ?? '',
			...bookAuthors(book),
		].map(normalizeField)
		searchFieldCache.set(book, fields)
	}
	return fields
}

export const filterBooks = (books: CloudBook[], filters: BookFilters) => {
	const normalizations = new Map<string, string>()
	const normalizeOnce = (value: string) => {
		let normalized = normalizations.get(value)
		if (normalized === undefined) {
			normalized = normalize(value)
			normalizations.set(value, normalized)
		}
		return normalized
	}
	const terms = normalizeOnce(filters.query)
		.trim()
		.split(/\s+/u)
		.filter(Boolean)
	const statuses =
		filters.status !== undefined && filters.status !== 'all'
			? filters.statuses
			: undefined
	if (
		filters.format === 'all' &&
		(filters.genre ?? 'all') === 'all' &&
		statuses === undefined &&
		terms.length === 0
	)
		return books
	const filtered = books.filter((book) => {
		if (filters.format !== 'all' && book.format !== filters.format) return false
		if (!matchesGenre(book, filters.genre)) return false
		if (
			statuses !== undefined &&
			statusOf(statuses, book.id) !== filters.status
		)
			return false
		if (terms.length === 0) return true
		return terms.every((term) =>
			searchFields(book, normalizeOnce).some((field) => field.includes(term)),
		)
	})
	return filtered.length === books.length ? books : filtered
}

export const sortBooks = (books: CloudBook[], sort: BookSort) => {
	if (sort !== 'newest') return [...books].sort(comparators[sort])
	return books
		.map((book) => ({
			book,
			time: book.uploadedAt ? Date.parse(book.uploadedAt) : Number.NaN,
		}))
		.sort((left, right) => {
			if (!left.book.uploadedAt && !right.book.uploadedAt)
				return compareTitle(left.book, right.book)
			if (!left.book.uploadedAt) return 1
			if (!right.book.uploadedAt) return -1
			const dateOrder = right.time - left.time
			if (dateOrder) return dateOrder
			return compareTitle(left.book, right.book)
		})
		.map(({ book }) => book)
}

// Preview grids need only a few newest books, so ties are sorted inside a small candidate pool.
export const selectNewestBooks = (books: CloudBook[], count: number) => {
	if (count <= 0) return []
	const entries = books.flatMap((book) =>
		book.uploadedAt ? [{ book, time: Date.parse(book.uploadedAt) }] : [],
	)
	if (entries.length === 0) return []
	const cutoff = entries
		.map(({ time }) => time)
		.sort((left, right) => right - left)
		.at(Math.min(count, entries.length) - 1)
	return entries
		.filter(({ time }) => cutoff !== undefined && time >= cutoff)
		.sort(
			(left, right) =>
				right.time - left.time || compareTitle(left.book, right.book),
		)
		.slice(0, count)
		.map(({ book }) => book)
}

export interface HistorySeriesEntry {
	kind: 'series'
	series: string
	books: CloudBook[]
	readAt: number
	representative: CloudBook
}

export interface HistoryBookEntry {
	kind: 'book'
	book: CloudBook
	readAt: number
}

export type HistoryEntry = HistorySeriesEntry | HistoryBookEntry

const entryName = (entry: HistoryEntry) =>
	entry.kind === 'series' ? entry.series : entry.book.name

const entryId = (entry: HistoryEntry) =>
	entry.kind === 'series' ? entry.representative.id : entry.book.id

const readAtOf = (book: CloudBook, recency: Record<string, number>) => {
	const readAt = recency[book.id]
	return typeof readAt === 'number' && readAt > 0 ? readAt : undefined
}

export const latestReadBook = (
	books: CloudBook[],
	recency: Record<string, number>,
) => {
	let latest: CloudBook | undefined
	let readAt = 0
	for (const book of books) {
		const at = readAtOf(book, recency)
		if (at === undefined) continue
		// readAtOf only returns positive values, so the first hit beats readAt 0.
		if (at > readAt || (at === readAt && book.id < latest!.id)) {
			latest = book
			readAt = at
		}
	}
	return latest === undefined ? undefined : { book: latest, readAt }
}

export const selectHistoryEntries = (
	books: CloudBook[],
	recency: Record<string, number>,
): HistoryEntry[] => {
	const readSeries = new Set<string>()
	const readStandalone = new Set<string>()
	for (const book of books) {
		if (readAtOf(book, recency) === undefined) continue
		if (book.series === undefined) readStandalone.add(book.id)
		else readSeries.add(book.series)
	}
	if (readSeries.size === 0 && readStandalone.size === 0) return []
	const relevant = books.filter((book) =>
		book.series === undefined
			? readStandalone.has(book.id)
			: readSeries.has(book.series),
	)
	const entries: HistoryEntry[] = []
	for (const group of groupBooks(relevant)) {
		if (group.series === undefined) {
			for (const book of group.books) {
				const readAt = readAtOf(book, recency)
				if (readAt !== undefined) entries.push({ kind: 'book', book, readAt })
			}
			continue
		}
		const latest = latestReadBook(group.books, recency)
		if (latest)
			entries.push({
				kind: 'series',
				series: group.series,
				books: group.books,
				readAt: latest.readAt,
				representative: latest.book,
			})
	}
	return entries.sort(
		(left, right) =>
			right.readAt - left.readAt ||
			compareSeries(entryName(left), entryName(right)) ||
			entryId(left).localeCompare(entryId(right)),
	)
}

let readAtFormatter: Intl.DateTimeFormat | undefined

export const formatReadAt = (readAt: number) => {
	if (!Number.isSafeInteger(readAt) || readAt <= 0) return ''
	const date = new Date(readAt)
	if (!Number.isFinite(date.getTime())) return ''
	readAtFormatter ??= new Intl.DateTimeFormat('ja-JP', {
		dateStyle: 'medium',
	})
	return readAtFormatter.format(date)
}

// Valid author names in first-seen order, de-duplicated.
export const seriesAuthors = (books: readonly CloudBook[]) => [
	...new Set(books.flatMap(bookAuthors)),
]

export interface RelatedSeriesEntry {
	series: string
	book: CloudBook
}

const isRelatedVolume = (
	book: CloudBook,
	seriesName: string,
	authors: Set<string>,
) =>
	book.series !== undefined &&
	book.series !== seriesName &&
	bookAuthors(book).some((author) => authors.has(author))

// Other named series that share any of the given authors, in natural order.
// Each series is represented by its first matching volume in title order.
export const selectRelatedSeries = (
	books: readonly CloudBook[],
	seriesName: string | undefined,
	authors: readonly string[],
): RelatedSeriesEntry[] => {
	if (seriesName === undefined || authors.length === 0) return []
	const authorSet = new Set(authors)
	const representatives = new Map<string, CloudBook>()
	for (const book of books) {
		const series = book.series
		if (series === undefined || !isRelatedVolume(book, seriesName, authorSet))
			continue
		const representative = representatives.get(series)
		if (representative === undefined || compareTitle(book, representative) < 0)
			representatives.set(series, book)
	}
	return [...representatives]
		.map(([series, book]) => ({ series, book }))
		.sort(
			(left, right) =>
				compareSeriesName(left.book, right.book) ||
				compareTitle(left.book, right.book),
		)
}

export const groupBooks = (books: CloudBook[]) => {
	const groups = new Map<string | undefined, CloudBook[]>()
	for (const book of books) {
		const group = groups.get(book.series)
		if (group) group.push(book)
		else groups.set(book.series, [book])
	}
	return [...groups]
		.map(([series, groupBooks]) => ({
			series,
			books: groupBooks.sort(compareTitle),
		}))
		.sort((left, right) => compareSeriesBooks(left.books[0]!, right.books[0]!))
}

export interface UploadDateGroup {
	date: string | undefined
	books: CloudBook[]
}

const uploadDayOf = (book: CloudBook): string | undefined => {
	const uploadedAt = book.uploadedAt
	if (uploadedAt === undefined) return undefined
	if (!/^\d{4}-\d{2}-\d{2}/.test(uploadedAt)) return undefined
	const day = uploadedAt.slice(0, 10)
	return Number.isFinite(Date.parse(uploadedAt)) ? day : undefined
}

// 'YYYY-MM-DD' -> 'YYYY年M月D日' without Date, so group headings never shift with timezones.
export const formatUploadDay = (day: string) => {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
	if (!match) return day
	return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`
}

// Newest upload day first; books without a valid upload day stay last.
export const groupBooksByUploadDate = (
	books: CloudBook[],
): UploadDateGroup[] => {
	const groups = new Map<string | undefined, CloudBook[]>()
	for (const book of sortBooks(books, 'newest')) {
		const day = uploadDayOf(book)
		const group = groups.get(day)
		if (group) group.push(book)
		else groups.set(day, [book])
	}
	return [...groups].map(([date, groupBooks]) => ({
		date,
		books: groupBooks,
	}))
}
