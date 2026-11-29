import type { D1Database } from '@cloudflare/workers-types'

import { verifiedSubject, type AccessEnv } from '#server/access.ts'

interface ReadLaterEnv extends AccessEnv {
	DB?: D1Database
}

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

const listSaves = async (db: D1Database, userId: string) => {
	const result = await db
		.prepare(
			'SELECT book_id AS bookId, saved_at AS savedAt FROM read_later WHERE user_id = ? ORDER BY saved_at DESC, book_id',
		)
		.bind(userId)
		.all<{ bookId: string; savedAt: number }>()
	return reply({ saves: result.results })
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

const writeRejection = (request: Request) => {
	if (request.method !== 'PUT' && request.method !== 'DELETE')
		return reply({ error: 'method not allowed' }, 405, { Allow: 'PUT, DELETE' })
	if (!originAllowed(request)) return reply({ error: 'invalid origin' }, 403)
	return undefined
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

export const handleReadLaterItem = async (
	request: Request,
	env: ReadLaterEnv,
	bookId: string,
) => {
	const auth = await verifiedSubject(request, env)
	if (auth.status !== 200) return reply({ error: 'unauthorized' }, auth.status)
	if (!validBookId(bookId)) return reply({ error: 'invalid book id' }, 400)
	const db = env.DB
	if (!db) return reply({ error: 'database unavailable' }, 503)
	const rejected = writeRejection(request)
	if (rejected) return rejected
	try {
		if (request.method === 'PUT') return await putSave(db, auth.subject, bookId)
		return await deleteSave(db, auth.subject, bookId)
	} catch {
		return reply({ error: 'database unavailable' }, 503)
	}
}
