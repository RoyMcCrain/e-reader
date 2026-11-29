import { listOfflineSaves } from '#lib/library/offline-books'
import type { OfflineSave } from '#lib/library/offline-books'
import type { CloudBook } from '#lib/library/types'

export interface ReadLaterEntry {
	bookId: string
	savedAt: number
}

export interface SavedBook {
	bookId: string
	name: string
	format: 'epub' | 'zip'
	size: number
	savedAt: number
	local: boolean
}

type LocalSave = Pick<
	OfflineSave,
	'bookId' | 'name' | 'format' | 'size' | 'savedAt'
>

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const validId = (value: unknown): value is string =>
	typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)

const parseEntry = (item: unknown): ReadLaterEntry | undefined => {
	if (!isRecord(item)) return undefined
	const { bookId, savedAt } = item
	if (!validId(bookId)) return undefined
	if (!Number.isSafeInteger(savedAt) || (savedAt as number) <= 0)
		return undefined
	return { bookId, savedAt: savedAt as number }
}

// Server rows are Unix seconds; invalid rows are skipped like parseRecency does.
const parseEntries = (data: unknown): ReadLaterEntry[] | undefined => {
	if (!isRecord(data) || !Array.isArray(data.saves)) return undefined
	return (data.saves as unknown[])
		.map(parseEntry)
		.filter((entry): entry is ReadLaterEntry => entry !== undefined)
}

// Best-effort: any failure yields undefined so the caller falls back to local saves.
export const listReadLater = async (): Promise<
	ReadLaterEntry[] | undefined
> => {
	try {
		const response = await fetch('/api/read-later', {
			credentials: 'same-origin',
		})
		if (!response.ok) {
			await response.body?.cancel()
			return undefined
		}
		return parseEntries(await response.json())
	} catch {
		return undefined
	}
}

const writeReadLater = async (bookId: string, method: 'PUT' | 'DELETE') => {
	const response = await fetch(`/api/read-later/${bookId}`, {
		method,
		credentials: 'same-origin',
	})
	if (!response.ok) {
		await response.body?.cancel()
		throw new Error(`HTTP ${response.status}`)
	}
}

export const saveReadLater = (bookId: string): Promise<void> =>
	writeReadLater(bookId, 'PUT')

export const removeReadLater = (bookId: string): Promise<void> =>
	writeReadLater(bookId, 'DELETE')

const metadataOf = (
	bookId: string,
	books: Map<string, CloudBook>,
	local: Map<string, LocalSave>,
) => {
	const book = books.get(bookId)
	if (book) return { name: book.name, format: book.format, size: book.size }
	const save = local.get(bookId)
	if (save) return { name: save.name, format: save.format, size: save.size }
	return undefined
}

const newestSavedAt = (local?: LocalSave, remote?: number) =>
	Math.max(local?.savedAt ?? 0, remote ?? 0)

// Union of server and device saves. Metadata prefers the book list, then the
// device copy; ids without either are dropped. savedAt is milliseconds.
export const mergeSavedBooks = (
	books: CloudBook[],
	local: LocalSave[],
	remote: ReadLaterEntry[] | undefined,
): SavedBook[] => {
	const bookById = new Map(books.map((book) => [book.id, book]))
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

// A failed local read or server read degrades to the other source instead of failing.
export const fetchMergedSaves = async (
	books: CloudBook[],
): Promise<SavedBook[]> => {
	const [local, remote] = await Promise.all([
		listOfflineSaves().catch((): LocalSave[] => []),
		listReadLater(),
	])
	return mergeSavedBooks(books, local, remote)
}
