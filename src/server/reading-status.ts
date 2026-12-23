import type { D1Database } from '@cloudflare/workers-types'

import { verifiedSubject, type AccessEnv } from '#server/access.ts'

interface ReadingStatusEnv extends AccessEnv {
	DB?: D1Database
}

interface StoredStatus {
	bookId: string
	status: 'reading' | 'finished'
	updatedAt: number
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const validReportedAt = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const readBody = async (
	request: Request,
): Promise<string | null | undefined> => {
	const reader = request.body?.getReader()
	if (!reader) return null
	const chunks: Uint8Array[] = []
	let size = 0
	while (true) {
		const { done, value } = await reader.read()
		if (done) break
		size += value.byteLength
		if (size > 1024) {
			await reader.cancel()
			return undefined
		}
		chunks.push(value)
	}
	const bytes = new Uint8Array(size)
	let offset = 0
	for (const chunk of chunks) {
		bytes.set(chunk, offset)
		offset += chunk.byteLength
	}
	return new TextDecoder().decode(bytes)
}

const parsePayload = async (request: Request) => {
	const raw = await readBody(request)
	if (raw === undefined) return { status: 413 as const }
	if (!raw) return { status: 400 as const }
	try {
		const body: unknown = JSON.parse(raw)
		if (!isRecord(body)) return { status: 400 as const }
		const { status, reportedAt } = body
		if (status !== 'reading' && status !== 'finished')
			return { status: 400 as const }
		if (reportedAt !== undefined && !validReportedAt(reportedAt))
			return { status: 400 as const }
		const input: {
			status: 'reading' | 'finished'
			reportedAt?: number
		} = {
			status,
			reportedAt,
		}
		return { input }
	} catch {
		return { status: 400 as const }
	}
}

const parseStartPayload = async (request: Request) => {
	const raw = await readBody(request)
	if (raw === undefined) return { status: 413 as const }
	if (!raw) return { status: 400 as const }
	try {
		const body: unknown = JSON.parse(raw)
		if (!isRecord(body)) return { status: 400 as const }
		if (!validReportedAt(body.reportedAt)) return { status: 400 as const }
		return { input: { reportedAt: body.reportedAt } }
	} catch {
		return { status: 400 as const }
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
			"INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, 'reading', ?) ON CONFLICT(user_id, book_id) DO NOTHING",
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
	const updatedAt = input.reportedAt ?? Math.floor(Date.now() / 1000)
	if (input.reportedAt === undefined) {
		await db
			.prepare(
				'INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, book_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at',
			)
			.bind(userId, bookId, input.status, updatedAt)
			.run()
	} else {
		await db
			.prepare(
				'INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, book_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at WHERE reading_statuses.updated_at <= ?',
			)
			.bind(userId, bookId, input.status, updatedAt, input.reportedAt)
			.run()
	}
	return statusReply(db, userId, bookId)
}

const deleteStatus = async (db: D1Database, userId: string, bookId: string) => {
	await db
		.prepare('DELETE FROM reading_statuses WHERE user_id = ? AND book_id = ?')
		.bind(userId, bookId)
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
		const result = await db
			.prepare(
				'SELECT book_id AS bookId, status, updated_at AS updatedAt FROM reading_statuses WHERE user_id = ? ORDER BY updated_at DESC, book_id',
			)
			.bind(auth.subject)
			.all<StoredStatus>()
		return reply({ statuses: result.results })
	} catch {
		return reply({ error: 'database unavailable' }, 503)
	}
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
	if (
		request.method !== 'POST' &&
		request.method !== 'PUT' &&
		request.method !== 'DELETE'
	)
		return reply({ error: 'method not allowed' }, 405, {
			Allow: 'POST, PUT, DELETE',
		})
	if (!originAllowed(request)) return reply({ error: 'invalid origin' }, 403)
	try {
		if (request.method === 'DELETE')
			return await deleteStatus(db, auth.subject, bookId)

		const contentType = request.headers
			.get('Content-Type')
			?.split(';', 1)[0]
			?.trim()
			.toLowerCase()
		if (contentType !== 'application/json')
			return reply({ error: 'json required' }, 415)
		if (request.method === 'POST') {
			const parsed = await parseStartPayload(request)
			if ('status' in parsed)
				return reply({ error: 'invalid payload' }, parsed.status)
			return await postStatus(db, auth.subject, bookId, parsed.input.reportedAt)
		}
		const parsed = await parsePayload(request)
		if ('status' in parsed)
			return reply({ error: 'invalid payload' }, parsed.status)
		return await putStatus(db, auth.subject, bookId, parsed.input)
	} catch {
		return reply({ error: 'database unavailable' }, 503)
	}
}
