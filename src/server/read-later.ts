import type { D1Database } from '@cloudflare/workers-types'

import { parseReadLaterSeriesName } from '#lib/library/metadata.ts'
import { verifiedSubject, type AccessEnv } from '#server/access.ts'

interface ReadLaterEnv extends AccessEnv {
	DB?: D1Database
}

type WriteAction = (db: D1Database, userId: string) => Promise<Response>

const headers = {
	'Cache-Control': 'private, no-store',
	'X-Content-Type-Options': 'nosniff',
}

const reply = (
	body: unknown,
	status = 200,
	extraHeaders: Record<string, string> = {},
) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			...headers,
			'Content-Type': 'application/json; charset=utf-8',
			...extraHeaders,
		},
	})

const validBookId = (value: string) => /^[a-f0-9]{64}$/u.test(value)

const originAllowed = (request: Request) =>
	request.headers.get('Origin') === new URL(request.url).origin

const listBookSaves = (db: D1Database, userId: string) =>
	db
		.prepare(
			'SELECT book_id AS bookId, saved_at AS savedAt FROM read_later WHERE user_id = ? ORDER BY saved_at DESC, book_id',
		)
		.bind(userId)
		.all<{ bookId: string; savedAt: number }>()

const listSeriesSaves = (db: D1Database, userId: string) =>
	db
		.prepare(
			'SELECT series, saved_at AS savedAt FROM read_later_series WHERE user_id = ? ORDER BY saved_at DESC, series',
		)
		.bind(userId)
		.all<{ series: string; savedAt: number }>()

const listSaves = async (db: D1Database, userId: string) => {
	const books = await listBookSaves(db, userId)
	const series = await listSeriesSaves(db, userId)
	return reply({ saves: books.results, seriesSaves: series.results })
}

const putSave = async (db: D1Database, userId: string, bookId: string) => {
	const savedAt = Math.floor(Date.now() / 1000)
	await db
		.prepare(
			'INSERT INTO read_later (user_id, book_id, saved_at) VALUES (?, ?, ?) ON CONFLICT(user_id, book_id) DO UPDATE SET saved_at = excluded.saved_at',
		)
		.bind(userId, bookId, savedAt)
		.run()
	return reply({ saved: { bookId, savedAt } })
}

const deleteSave = async (db: D1Database, userId: string, bookId: string) => {
	await db
		.prepare('DELETE FROM read_later WHERE user_id = ? AND book_id = ?')
		.bind(userId, bookId)
		.run()
	return reply({ deleted: true })
}

const putSeriesSave = async (
	db: D1Database,
	userId: string,
	series: string,
) => {
	const savedAt = Math.floor(Date.now() / 1000)
	await db
		.prepare(
			'INSERT INTO read_later_series (user_id, series, saved_at) VALUES (?, ?, ?) ON CONFLICT(user_id, series) DO UPDATE SET saved_at = excluded.saved_at',
		)
		.bind(userId, series, savedAt)
		.run()
	return reply({ saved: { series, savedAt } })
}

const deleteSeriesSave = async (
	db: D1Database,
	userId: string,
	series: string,
) => {
	await db
		.prepare('DELETE FROM read_later_series WHERE user_id = ? AND series = ?')
		.bind(userId, series)
		.run()
	return reply({ deleted: true })
}

const writeRejection = (request: Request) => {
	if (request.method !== 'PUT' && request.method !== 'DELETE')
		return reply({ error: 'method not allowed' }, 405, { Allow: 'PUT, DELETE' })
	if (!originAllowed(request)) return reply({ error: 'invalid origin' }, 403)
	return undefined
}

// Shared order for item writes: auth, input validity, database, method and origin.
const guardedWrite = async (
	request: Request,
	env: ReadLaterEnv,
	valid: boolean,
	invalidError: string,
	actions: { put: WriteAction; remove: WriteAction },
) => {
	const auth = await verifiedSubject(request, env)
	if (auth.status !== 200) return reply({ error: 'unauthorized' }, auth.status)
	if (!valid) return reply({ error: invalidError }, 400)
	const db = env.DB
	if (!db) return reply({ error: 'database unavailable' }, 503)
	const rejected = writeRejection(request)
	if (rejected) return rejected
	try {
		const action = request.method === 'PUT' ? actions.put : actions.remove
		return await action(db, auth.subject)
	} catch {
		return reply({ error: 'database unavailable' }, 503)
	}
}

export const handleReadLater = async (request: Request, env: ReadLaterEnv) => {
	const auth = await verifiedSubject(request, env)
	if (auth.status !== 200) return reply({ error: 'unauthorized' }, auth.status)
	const db = env.DB
	if (!db) return reply({ error: 'database unavailable' }, 503)
	if (request.method !== 'GET')
		return reply({ error: 'method not allowed' }, 405, { Allow: 'GET' })
	try {
		return await listSaves(db, auth.subject)
	} catch {
		return reply({ error: 'database unavailable' }, 503)
	}
}

export const handleReadLaterItem = (
	request: Request,
	env: ReadLaterEnv,
	bookId: string,
) =>
	guardedWrite(request, env, validBookId(bookId), 'invalid book id', {
		put: (db, userId) => putSave(db, userId, bookId),
		remove: (db, userId) => deleteSave(db, userId, bookId),
	})

// Library series names are trimmed, so saves use the same key.
export const handleReadLaterSeriesItem = (
	request: Request,
	env: ReadLaterEnv,
	name: string,
) => {
	const series = parseReadLaterSeriesName(name)
	return guardedWrite(
		request,
		env,
		series !== undefined,
		'invalid series name',
		{
			put: (db, userId) => putSeriesSave(db, userId, series!),
			remove: (db, userId) => deleteSeriesSave(db, userId, series!),
		},
	)
}
