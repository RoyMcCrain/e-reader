import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'

import type { BookChanges } from '#lib/library/book-edits.ts'
import type { CloudBook, LibraryResponse } from '#lib/library/types.ts'

export interface StoredOverride {
	bookId: string
	changes: string
}

// Reads the revision and every stored override in one D1 batch, so both come from one snapshot.
export const readEditSnapshot = async (db: D1Database) => {
	const [state, edits] = await db.batch([
		db.prepare('SELECT revision FROM library_edit_state WHERE id = 1'),
		db.prepare('SELECT book_id AS bookId, changes FROM library_book_edits'),
	])
	const revision = (state!.results as { revision: string }[])[0]?.revision ?? ''
	return {
		revision,
		edits: edits!.results as StoredOverride[],
	}
}

export const parseStoredChanges = (row: StoredOverride) => {
	try {
		const value: unknown = JSON.parse(row.changes)
		return value && typeof value === 'object' && !Array.isArray(value)
			? (value as Partial<BookChanges>)
			: undefined
	} catch {
		return undefined
	}
}

// A rename replaces the file name; the route has already checked the format extension.
const applyName = (book: CloudBook, name: string | undefined) => {
	if (name !== undefined) book.name = name
}

const applyAuthors = (book: CloudBook, authors: string[] | undefined) => {
	if (authors === undefined) return
	// An author edit replaces the legacy single author as well.
	delete book.author
	if (authors.length === 0) delete book.authors
	else book.authors = authors
}

const applyGenre = (book: CloudBook, genre: BookChanges['genre']) => {
	if (genre === undefined) return
	if (genre === '') delete book.genre
	else book.genre = genre
}

const applySeries = (book: CloudBook, series: string | undefined) => {
	if (series === undefined) return
	if (series === '') delete book.series
	else book.series = series
}

const applyChanges = (book: CloudBook, changes: Partial<BookChanges>) => {
	applyName(book, changes.name)
	applyAuthors(book, changes.authors)
	applyGenre(book, changes.genre)
	applySeries(book, changes.series)
	return book
}

// Stored edits are only applied to books that exist in the R2 manifest.
export const overlayEdits = (
	library: LibraryResponse,
	stored: StoredOverride[],
): LibraryResponse => {
	const overrides = new Map<string, Partial<BookChanges>>()
	for (const row of stored) {
		const changes = parseStoredChanges(row)
		if (changes) overrides.set(row.bookId, changes)
	}
	return {
		books: library.books.map((book) => {
			const changes = overrides.get(book.id)
			return changes ? applyChanges({ ...book }, changes) : book
		}),
	}
}

// The patch carries only the fields that were set; explicit empty values are kept.
export const editPatch = (changes: BookChanges) => {
	const patch: Partial<BookChanges> = {}
	if (changes.name !== undefined) patch.name = changes.name
	if (changes.authors !== undefined) patch.authors = changes.authors
	if (changes.genre !== undefined) patch.genre = changes.genre
	if (changes.series !== undefined) patch.series = changes.series
	return patch
}

// The response shows what the committed write stored, using the same snapshot the write read.
// Each row is merged the way json_patch merges it, so earlier fields of the same book survive.
export const withPendingEdit = (
	stored: StoredOverride[],
	bookIds: string[],
	patch: Partial<BookChanges>,
): StoredOverride[] => {
	const merged = new Map<string, Partial<BookChanges>>()
	for (const row of stored) {
		const changes = parseStoredChanges(row)
		if (changes) merged.set(row.bookId, changes)
	}
	for (const bookId of bookIds)
		merged.set(bookId, { ...merged.get(bookId), ...patch })
	return [...merged].map(([bookId, changes]) => ({
		bookId,
		changes: JSON.stringify(changes),
	}))
}

// The claim runs first; the other statements only apply when this write won the revision.
const commitRevision = async (
	db: D1Database,
	expectedRevision: string,
	writes: (db: D1Database, nextRevision: string) => D1PreparedStatement[],
) => {
	const nextRevision = crypto.randomUUID()
	const results = await db.batch([
		db
			.prepare(
				'UPDATE library_edit_state SET revision = ? WHERE id = 1 AND revision = ?',
			)
			.bind(nextRevision, expectedRevision),
		...writes(db, nextRevision),
	])
	return results[0]?.meta.changes === 1
}

// One bind of the patch and the id list; json_each fans it out to every row.
const upsertEdits = (
	db: D1Database,
	ids: string[],
	patch: Partial<BookChanges>,
	nextRevision: string,
) =>
	db
		.prepare(
			`INSERT INTO library_book_edits (book_id, changes)
SELECT value, ? FROM json_each(?)
WHERE EXISTS (SELECT 1 FROM library_edit_state WHERE id = 1 AND revision = ?)
ON CONFLICT(book_id) DO UPDATE SET changes = json_patch(library_book_edits.changes, excluded.changes)`,
		)
		.bind(JSON.stringify(patch), JSON.stringify(ids), nextRevision)

export const applyBookEdit = (
	db: D1Database,
	expectedRevision: string,
	ids: string[],
	changes: BookChanges,
) =>
	commitRevision(db, expectedRevision, (database, nextRevision) => [
		upsertEdits(database, ids, editPatch(changes), nextRevision),
	])

// Series move: every volume in the current series gets the new name in the same batch,
// and the saved read-later series row moves with it, keeping the newer saved timestamp.
export const applySeriesRename = (
	db: D1Database,
	expectedRevision: string,
	from: string,
	to: string,
	targetIds: string[],
) =>
	commitRevision(db, expectedRevision, (database, nextRevision) => [
		upsertEdits(database, targetIds, { series: to }, nextRevision),
		database
			.prepare(
				`INSERT INTO read_later_series (user_id, series, saved_at)
SELECT user_id, ?, saved_at FROM read_later_series WHERE series = ?
AND EXISTS (SELECT 1 FROM library_edit_state WHERE id = 1 AND revision = ?)
ON CONFLICT(user_id, series) DO UPDATE SET saved_at = MAX(read_later_series.saved_at, excluded.saved_at)`,
			)
			.bind(to, from, nextRevision),
		database
			.prepare(
				`DELETE FROM read_later_series WHERE series = ?
AND EXISTS (SELECT 1 FROM library_edit_state WHERE id = 1 AND revision = ?)`,
			)
			.bind(from, nextRevision),
	])

export const readSeriesBooks = (library: LibraryResponse, series: string) =>
	library.books.filter((book) => book.series === series).map((book) => book.id)
