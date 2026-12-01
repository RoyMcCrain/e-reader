import type { D1Database } from '@cloudflare/workers-types'

import { parseBookEditRequest } from '#lib/library/book-edits.ts'
import type { BookChanges, BookEditRequest } from '#lib/library/book-edits.ts'
import { fileNameMatchesFormat } from '#lib/library/file-name.ts'
import type { LibraryResponse } from '#lib/library/types.ts'
import {
	applyBookEdit,
	applySeriesRename,
	editPatch,
	overlayEdits,
	readEditSnapshot,
	readSeriesBooks,
	type StoredOverride,
	withPendingEdit,
} from '#server/library-edits.ts'

const headers = {
	'Cache-Control': 'private, no-store',
	'X-Content-Type-Options': 'nosniff',
}

const reply = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			...headers,
			'Content-Type': 'application/json; charset=utf-8',
		},
	})

const bodyLimit = 100 * 1024

// Reads the streamed body with its own byte cap; Content-Length is never trusted.
type BodyResult = { text: string } | { status: 400 | 413 }

const readLimitedBody = async (request: Request): Promise<BodyResult> => {
	const reader = request.body?.getReader()
	if (!reader) return { status: 400 }
	const chunks: Uint8Array[] = []
	let size = 0
	while (true) {
		const { done, value } = await reader.read()
		if (done) break
		size += value.byteLength
		if (size > bodyLimit) {
			await reader.cancel()
			return { status: 413 }
		}
		chunks.push(value)
	}
	const bytes = new Uint8Array(size)
	let offset = 0
	for (const chunk of chunks) {
		bytes.set(chunk, offset)
		offset += chunk.byteLength
	}
	return { text: new TextDecoder().decode(bytes) }
}

const isJsonContentType = (request: Request) =>
	request.headers
		.get('Content-Type')
		?.split(';', 1)[0]
		?.trim()
		.toLowerCase() === 'application/json'

const isSameOrigin = (request: Request) =>
	request.headers.get('Origin') === new URL(request.url).origin

const parseEditBody = async (request: Request) => {
	const body = await readLimitedBody(request)
	if (!('text' in body)) return body
	try {
		const parsed = parseBookEditRequest(JSON.parse(body.text))
		return parsed ? { request: parsed } : { status: 400 as const }
	} catch {
		return { status: 400 as const }
	}
}

// The manifest must contain every target; a missing id is 404 and writes nothing.
const everyTargetExists = (library: LibraryResponse, ids: string[]) => {
	const known = new Set(library.books.map((book) => book.id))
	return ids.every((id) => known.has(id))
}

// The committed write is shown from the snapshot it read plus its own patch, so no
// second D1 read happens after a successful write.
const committedList = (
	library: LibraryResponse,
	stored: StoredOverride[],
	ids: string[],
	patch: Partial<BookChanges>,
) =>
	reply({
		books: overlayEdits(library, withPendingEdit(stored, ids, patch)).books,
	})

// The extension belongs to the book format, which only the manifest knows.
const nameFitsTargets = (
	library: LibraryResponse,
	edit: Extract<BookEditRequest, { kind: 'books' }>,
) => {
	const name = edit.changes.name
	if (name === undefined) return true
	return library.books
		.filter((book) => edit.ids.includes(book.id))
		.every((book) => fileNameMatchesFormat(name, book.format))
}

const commitBookEdit = async (
	db: D1Database,
	library: LibraryResponse,
	edit: Extract<BookEditRequest, { kind: 'books' }>,
) => {
	if (!everyTargetExists(library, edit.ids))
		return reply({ error: 'not found' }, 404)
	if (!nameFitsTargets(library, edit))
		return reply({ error: 'invalid payload' }, 400)
	const snapshot = await readEditSnapshot(db)
	const committed = await applyBookEdit(
		db,
		snapshot.revision,
		edit.ids,
		edit.changes,
	)
	return committed
		? committedList(library, snapshot.edits, edit.ids, editPatch(edit.changes))
		: reply({ error: 'conflict' }, 409)
}

const commitSeriesRename = async (
	db: D1Database,
	library: LibraryResponse,
	edit: Extract<BookEditRequest, { kind: 'rename-series' }>,
) => {
	const snapshot = await readEditSnapshot(db)
	const effective = overlayEdits(library, snapshot.edits)
	const targetIds = readSeriesBooks(effective, edit.from)
	if (targetIds.length === 0) return reply({ error: 'not found' }, 404)
	if (readSeriesBooks(effective, edit.to).length > 0)
		return reply({ error: 'conflict' }, 409)
	const committed = await applySeriesRename(
		db,
		snapshot.revision,
		edit.from,
		edit.to,
		targetIds,
	)
	return committed
		? committedList(library, snapshot.edits, targetIds, { series: edit.to })
		: reply({ error: 'conflict' }, 409)
}

const commit = (
	db: D1Database,
	library: LibraryResponse,
	edit: BookEditRequest,
) =>
	edit.kind === 'books'
		? commitBookEdit(db, library, edit)
		: commitSeriesRename(db, library, edit)

// Runs after the owner check in handleLibrary. The request is only read once it is
// same-origin JSON within the byte cap, so an unauthenticated caller never reaches D1.
// The manifest is loaded only after the request is valid, so bad requests skip R2 I/O.
export const handleBookEdit = async (
	request: Request,
	db: D1Database | undefined,
	loadLibrary: () => Promise<LibraryResponse | null>,
) => {
	if (!isSameOrigin(request)) return reply({ error: 'invalid origin' }, 403)
	if (!isJsonContentType(request)) return reply({ error: 'json required' }, 415)
	const parsed = await parseEditBody(request)
	if ('status' in parsed)
		return reply({ error: 'invalid payload' }, parsed.status)
	if (!db) return reply({ error: 'database unavailable' }, 503)
	const library = await loadLibrary()
	if (!library) return reply({ error: 'library unavailable' }, 503)
	return commit(db, library, parsed.request)
}
