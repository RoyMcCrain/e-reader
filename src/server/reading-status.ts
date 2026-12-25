import type { D1Database } from '@cloudflare/workers-types'

import { verifiedSubject, type AccessEnv } from '#server/access.ts'
import {
	isJsonRequest,
	isRecord,
	reply,
	readCappedBody,
	sameOrigin,
	validBookId,
} from '#server/http.ts'

interface ReadingStatusEnv extends AccessEnv {
	DB?: D1Database
}

interface StoredStatus {
	bookId: string
	status: 'unread' | 'reading' | 'finished'
	updatedAt: number
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

const validReportedAt = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const readJson = async (request: Request) => {
	const raw = await readCappedBody(request, 1024)
	if (raw === undefined) return 413
	try {
		const body: unknown = JSON.parse(raw ?? '')
		return isRecord(body) ? body : 400
	} catch {
		return 400
	}
}

const selectStatus = (db: D1Database, userId: string, bookId: string) =>
	db
		.prepare(
			'SELECT book_id AS bookId, status, updated_at AS updatedAt FROM reading_statuses WHERE user_id = ? AND book_id = ?',
		)
		.bind(userId, bookId)
		.first<StoredStatus>()

const statusReply = async (db: D1Database, userId: string, bookId: string) =>
	reply({ status: await selectStatus(db, userId, bookId) })

const postStatus = async (
	db: D1Database,
	userId: string,
	bookId: string,
	reportedAt: number,
) => {
	await db
		.prepare(
			"INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, 'reading', ?) ON CONFLICT(user_id, book_id) DO UPDATE SET status = 'reading', updated_at = excluded.updated_at WHERE reading_statuses.status = 'unread' AND reading_statuses.updated_at < excluded.updated_at",
		)
		.bind(userId, bookId, reportedAt)
		.run()
	return statusReply(db, userId, bookId)
}

const putStatus = async (
	db: D1Database,
	userId: string,
	bookId: string,
	input: { status: 'reading' | 'finished'; reportedAt?: number },
) => {
	const base =
		'INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, book_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at'
	const query =
		input.reportedAt === undefined
			? base
			: `${base} WHERE reading_statuses.updated_at < excluded.updated_at OR (reading_statuses.updated_at = excluded.updated_at AND reading_statuses.status != 'unread')`
	const updatedAt = input.reportedAt ?? nowSeconds()
	await db.prepare(query).bind(userId, bookId, input.status, updatedAt).run()
	return statusReply(db, userId, bookId)
}

const deleteStatus = async (db: D1Database, userId: string, bookId: string) => {
	await db
		.prepare(
			"INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, 'unread', ?) ON CONFLICT(user_id, book_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at",
		)
		.bind(userId, bookId, nowSeconds())
		.run()
	return reply({ deleted: true })
}

export const handleReadingStatuses = async (
	request: Request,
	env: ReadingStatusEnv,
) => {
	const auth = await verifiedSubject(request, env)
	if (auth.status !== 200) return reply({ error: 'unauthorized' }, auth.status)
	const db = env.DB
	if (!db) return reply({ error: 'database unavailable' }, 503)
	if (request.method !== 'GET')
		return reply({ error: 'method not allowed' }, 405, { Allow: 'GET' })
	try {
		// The client only maps book ids to statuses, so the list skips sorting.
		const result = await db
			.prepare(
				"SELECT book_id AS bookId, status FROM reading_statuses WHERE user_id = ? AND status != 'unread'",
			)
			.bind(auth.subject)
			.all<Pick<StoredStatus, 'bookId' | 'status'>>()
		return reply({ statuses: result.results })
	} catch {
		return reply({ error: 'database unavailable' }, 503)
	}
}

const writeStartStatus = (
	db: D1Database,
	userId: string,
	bookId: string,
	body: Record<string, unknown>,
) => {
	if (!validReportedAt(body.reportedAt))
		return reply({ error: 'invalid payload' }, 400)
	return postStatus(db, userId, bookId, Math.min(body.reportedAt, nowSeconds()))
}

const writePutStatus = (
	db: D1Database,
	userId: string,
	bookId: string,
	body: Record<string, unknown>,
) => {
	const { status, reportedAt } = body
	if (
		(status !== 'reading' && status !== 'finished') ||
		(reportedAt !== undefined && !validReportedAt(reportedAt))
	)
		return reply({ error: 'invalid payload' }, 400)
	return putStatus(db, userId, bookId, {
		status,
		reportedAt:
			reportedAt === undefined ? undefined : Math.min(reportedAt, nowSeconds()),
	})
}

const writeReadingStatus = async (
	request: Request,
	db: D1Database,
	userId: string,
	bookId: string,
) => {
	if (request.method === 'DELETE') return deleteStatus(db, userId, bookId)
	if (!isJsonRequest(request)) return reply({ error: 'json required' }, 415)
	const body = await readJson(request)
	if (typeof body === 'number') return reply({ error: 'invalid payload' }, body)
	if (request.method === 'POST')
		return writeStartStatus(db, userId, bookId, body)
	return writePutStatus(db, userId, bookId, body)
}

export const handleReadingStatus = async (
	request: Request,
	env: ReadingStatusEnv,
	bookId: string,
) => {
	const auth = await verifiedSubject(request, env)
	if (auth.status !== 200) return reply({ error: 'unauthorized' }, auth.status)
	if (!validBookId(bookId)) return reply({ error: 'invalid book id' }, 400)
	const db = env.DB
	if (!db) return reply({ error: 'database unavailable' }, 503)
	if (!['POST', 'PUT', 'DELETE'].includes(request.method))
		return reply({ error: 'method not allowed' }, 405, {
			Allow: 'POST, PUT, DELETE',
		})
	if (!sameOrigin(request)) return reply({ error: 'invalid origin' }, 403)
	try {
		return await writeReadingStatus(request, db, auth.subject, bookId)
	} catch {
		return reply({ error: 'database unavailable' }, 503)
	}
}
