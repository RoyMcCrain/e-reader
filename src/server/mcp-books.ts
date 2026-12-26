import { fileBaseName } from '#lib/library/file-name.ts'
import { statusOf } from '#lib/library/reading-status.ts'
import type { ReadingStatuses } from '#lib/library/reading-status.ts'
import type { CloudBook } from '#lib/library/types.ts'

export interface PositionRow {
	bookId: string
	updatedAt: number
}

// Database times are epoch seconds; MCP clients receive ISO 8601 UTC strings.
export const isoTime = (seconds: number) =>
	new Date(seconds * 1000).toISOString()

export const bookView = (book: CloudBook, statuses: ReadingStatuses) => {
	const authors = [...new Set([book.author, ...(book.authors ?? [])])].filter(
		(name): name is string => name !== undefined,
	)
	return {
		id: book.id,
		title: fileBaseName(book.name),
		format: book.format,
		status: statusOf(statuses, book.id),
		...(book.series === undefined ? {} : { series: book.series }),
		...(authors.length === 0 ? {} : { authors }),
		...(book.genre === undefined ? {} : { genre: book.genre }),
		...(book.uploadedAt === undefined ? {} : { uploadedAt: book.uploadedAt }),
	}
}

// Rows for books missing from the library are dropped, so stale saves and positions stay hidden.
export const resolveBookRows = <Row extends { bookId: string }>(
	books: CloudBook[],
	rows: Row[],
) => {
	const byId = new Map(books.map((book) => [book.id, book]))
	return rows.flatMap((row) => {
		const book = byId.get(row.bookId)
		return book ? [{ book, row }] : []
	})
}
