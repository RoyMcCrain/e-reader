import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'

import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { Miniflare } from 'miniflare'

import {
	handleReadingStatus,
	handleReadingStatuses,
} from '#server/reading-status.ts'

const team = 'reading-status-test.cloudflareaccess.com'
const issuer = `https://${team}`
const book = 'a'.repeat(64)
const statusMigration = '20261222162938_aromatic_caretaker.sql'

const createMiniflare = () =>
	new Miniflare({
		workers: [
			{
				config: {
					name: 'test',
					compatibilityDate: '2026-11-14',
					manifest: {
						mainModule: 'index.js',
						modulesRoot: process.cwd(),
						modules: {
							'index.js': {
								type: 'esm',
								contents: 'export default {fetch(){return new Response("ok")}}',
							},
						},
					},
					env: { DB: { type: 'd1', name: 'test' } },
				},
			},
		],
	})

const miniflare = createMiniflare()
const originalFetch = globalThis.fetch
let privateKey: CryptoKey
let jwk: Awaited<ReturnType<typeof exportJWK>>
let db: Awaited<ReturnType<typeof miniflare.getD1Database>>

const migrationFiles = async () =>
	(await readdir('db/migrations'))
		.filter((name) => name.endsWith('.sql'))
		.sort()

const applyMigrations = async (
	target: Awaited<ReturnType<typeof miniflare.getD1Database>>,
	files: string[],
) => {
	for (const migration of files)
		await target
			.prepare(await readFile(`db/migrations/${migration}`, 'utf8'))
			.run()
}

before(async () => {
	const pair = await generateKeyPair('RS256')
	privateKey = pair.privateKey
	jwk = await exportJWK(pair.publicKey)
	Object.assign(jwk, { kid: 'reading-status-key', alg: 'RS256', use: 'sig' })
	db = await miniflare.getD1Database('DB')
	await applyMigrations(db, await migrationFiles())
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : input.toString()
		return url === `${issuer}/cdn-cgi/access/certs`
			? Promise.resolve(new Response(JSON.stringify({ keys: [jwk] })))
			: originalFetch(input, init)
	}) as typeof fetch
})

after(async () => {
	globalThis.fetch = originalFetch
	await miniflare.dispose()
})

const envFor = () => ({
	DB: db,
	ACCESS_TEAM_DOMAIN: team,
	ACCESS_AUD: 'reading-status-audience',
	ACCESS_ALLOWED_EMAIL: 'owner@example.com',
})

const requestFor = async (
	method: string,
	{
		subject = 'reader',
		origin = 'https://reader.rrrr.dev',
		path = `/api/reading-status/${book}`,
		email = 'owner@example.com',
		body,
		contentType,
	}: {
		subject?: string
		origin?: string | null
		path?: string
		email?: string
		body?: string
		contentType?: string
	} = {},
) => {
	const now = Math.floor(Date.now() / 1000)
	const token = await new SignJWT({ email })
		.setProtectedHeader({ alg: 'RS256', kid: 'reading-status-key' })
		.setIssuer(issuer)
		.setAudience('reading-status-audience')
		.setSubject(subject)
		.setIssuedAt(now)
		.setExpirationTime(now + 300)
		.sign(privateKey)
	const headers = new Headers({ 'Cf-Access-Jwt-Assertion': token })
	if (origin !== null && method !== 'GET') headers.set('Origin', origin)
	if (contentType) headers.set('Content-Type', contentType)
	return new Request(`https://reader.rrrr.dev${path}`, {
		method,
		headers,
		body,
	})
}

const responseData = async (response: Response): Promise<unknown> =>
	response.json()

const item = async (
	method: string,
	bookId = book,
	options: Parameters<typeof requestFor>[1] = {},
) =>
	handleReadingStatus(
		await requestFor(method, {
			...options,
			path: `/api/reading-status/${bookId}`,
		}),
		envFor(),
		bookId,
	)

const list = async (subject = 'reader') =>
	handleReadingStatuses(
		await requestFor('GET', {
			subject,
			origin: null,
			path: '/api/reading-status',
		}),
		envFor(),
	)

// The list order is not part of the contract, so rows are compared by book id.
const listedStatuses = async (subject: string) => {
	const data = (await responseData(await list(subject))) as {
		statuses: { bookId: string }[]
	}
	return data.statuses.sort((a, b) => a.bookId.localeCompare(b.bookId))
}

const putStatus = async (
	bookId: string,
	payload: unknown,
	options: Parameters<typeof requestFor>[1] = {},
) =>
	item('PUT', bookId, {
		...options,
		body: JSON.stringify(payload),
		contentType: 'application/json',
	})

const postStart = async (
	bookId: string,
	reportedAt: number,
	options: Parameters<typeof requestFor>[1] = {},
) =>
	item('POST', bookId, {
		...options,
		body: JSON.stringify({ reportedAt }),
		contentType: 'application/json',
	})

void test('POST creates reading once and never moves a finished row back', async () => {
	const subject = 'post-flow'
	const bookId = '1'.repeat(64)
	const first = await postStart(bookId, 100, { subject })
	assert.equal(first.status, 200)
	assert.deepEqual(
		((await responseData(first)) as { status: { status: string } }).status
			.status,
		'reading',
	)
	const duplicate = await postStart(bookId, 101, { subject })
	assert.equal(
		((await responseData(duplicate)) as { status: { status: string } }).status
			.status,
		'reading',
	)
	const finished = await putStatus(bookId, { status: 'finished' }, { subject })
	assert.equal(finished.status, 200)
	const ignored = await postStart(bookId, 102, { subject })
	assert.equal(
		((await responseData(ignored)) as { status: { status: string } }).status
			.status,
		'finished',
	)
	assert.deepEqual(await responseData(await list('post-flow-other')), {
		statuses: [],
	})
})

void test('caps future reports so a later automatic finish is applied', async () => {
	const subject = 'future-report'
	const bookId = '9'.repeat(64)
	const now = Math.floor(Date.now() / 1000)
	const started = await postStart(bookId, now + 10 * 365 * 24 * 60 * 60, {
		subject,
	})
	const startedStatus = (await responseData(started)) as {
		status: { updatedAt: number }
	}
	assert.ok(startedStatus.status.updatedAt <= now)

	const finished = await putStatus(
		bookId,
		{ status: 'finished', reportedAt: now },
		{ subject },
	)
	assert.equal(
		((await responseData(finished)) as { status: { status: string } }).status
			.status,
		'finished',
	)
})

void test('automatic writes keep report times so a delayed start cannot block a finish', async () => {
	const subject = 'automatic-order'
	const bookId = '7'.repeat(64)
	const started = await postStart(bookId, 100, { subject })
	assert.deepEqual(
		(
			(await responseData(started)) as {
				status: { status: string; updatedAt: number }
			}
		).status,
		{ status: 'reading', updatedAt: 100, bookId },
	)
	const finished = await putStatus(
		bookId,
		{ status: 'finished', reportedAt: 101 },
		{ subject },
	)
	assert.deepEqual(
		(
			(await responseData(finished)) as {
				status: { status: string; updatedAt: number }
			}
		).status,
		{ status: 'finished', updatedAt: 101, bookId },
	)

	const reverseBook = '8'.repeat(64)
	await putStatus(
		reverseBook,
		{ status: 'finished', reportedAt: 201 },
		{ subject },
	)
	const lateStart = await postStart(reverseBook, 200, { subject })
	assert.deepEqual(
		(
			(await responseData(lateStart)) as {
				status: { status: string; updatedAt: number }
			}
		).status,
		{ status: 'finished', updatedAt: 201, bookId: reverseBook },
	)
})

void test('PUT and DELETE mutate only the subject row and GET lists read books', async () => {
	const subject = 'ordered-status'
	const ids = ['2'.repeat(64), '3'.repeat(64), '4'.repeat(64)]
	for (const [index, bookId] of ids.entries())
		await db
			.prepare(
				'INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, ?, ?)',
			)
			.bind(
				subject,
				bookId,
				index === 0 ? 'finished' : 'reading',
				index === 0 ? 50 : 100,
			)
			.run()
	assert.deepEqual(await listedStatuses(subject), [
		{ bookId: ids[0], status: 'finished' },
		{ bookId: ids[1], status: 'reading' },
		{ bookId: ids[2], status: 'reading' },
	])

	const target = ids[0]!
	const updated = await putStatus(target, { status: 'reading' }, { subject })
	assert.equal(
		((await responseData(updated)) as { status: { status: string } }).status
			.status,
		'reading',
	)
	const foreign = await putStatus(
		target,
		{ status: 'finished' },
		{ subject: 'someone-else' },
	)
	assert.equal(foreign.status, 200)
	assert.equal(
		(await db
			.prepare(
				'SELECT status FROM reading_statuses WHERE user_id = ? AND book_id = ?',
			)
			.bind(subject, target)
			.first<{ status: string }>())!.status,
		'reading',
	)
	assert.deepEqual(
		await responseData(await item('DELETE', target, { subject })),
		{
			deleted: true,
		},
	)
	assert.equal(
		(
			await db
				.prepare(
					'SELECT status FROM reading_statuses WHERE user_id = ? AND book_id = ?',
				)
				.bind('someone-else', target)
				.first<{ status: string }>()
		)?.status,
		'finished',
	)
	assert.equal(
		(
			await db
				.prepare(
					'SELECT status FROM reading_statuses WHERE user_id = ? AND book_id = ?',
				)
				.bind(subject, target)
				.first<{ status: string }>()
		)?.status,
		'unread',
	)
	assert.deepEqual(await listedStatuses(subject), [
		{ bookId: ids[1], status: 'reading' },
		{ bookId: ids[2], status: 'reading' },
	])
	assert.deepEqual(
		await responseData(await item('DELETE', target, { subject })),
		{
			deleted: true,
		},
	)
})

void test('unread marker rejects older and same-second automatic reports', async () => {
	const subject = 'unread-marker'
	const target = 'a'.repeat(64)
	await putStatus(target, { status: 'finished' }, { subject })
	await item('DELETE', target, { subject })
	await db
		.prepare(
			'UPDATE reading_statuses SET updated_at = ? WHERE user_id = ? AND book_id = ?',
		)
		.bind(1000, subject, target)
		.run()
	const marker = 1000
	const staleStart = await postStart(target, marker, { subject })
	assert.equal(
		((await responseData(staleStart)) as { status: { status: string } }).status
			.status,
		'unread',
	)
	const staleFinish = await putStatus(
		target,
		{ status: 'finished', reportedAt: marker },
		{ subject },
	)
	assert.equal(
		((await responseData(staleFinish)) as { status: { status: string } }).status
			.status,
		'unread',
	)
	assert.deepEqual(await responseData(await list(subject)), { statuses: [] })
	const newer = await postStart(target, marker + 1, { subject })
	assert.deepEqual(
		((await responseData(newer)) as { status: unknown }).status,
		{ bookId: target, status: 'reading', updatedAt: marker + 1 },
	)
})

void test('DELETE creates an unread marker before a delayed POST', async () => {
	const subject = 'delete-before-post'
	const target = 'd'.repeat(64)
	await item('DELETE', target, { subject })
	await db
		.prepare(
			'UPDATE reading_statuses SET updated_at = ? WHERE user_id = ? AND book_id = ?',
		)
		.bind(1000, subject, target)
		.run()
	const delayed = await postStart(target, 1000, { subject })
	assert.equal(
		((await responseData(delayed)) as { status: { status: string } }).status
			.status,
		'unread',
	)
})

void test('duplicate POST and POST after finished preserve the existing row timestamp', async () => {
	const subject = 'post-preserves-row'
	const target = 'b'.repeat(64)
	await postStart(target, 100, { subject })
	await postStart(target, 102, { subject })
	let row = await db
		.prepare(
			'SELECT status, updated_at AS updatedAt FROM reading_statuses WHERE user_id = ? AND book_id = ?',
		)
		.bind(subject, target)
		.first<{ status: string; updatedAt: number }>()
	assert.deepEqual(row, { status: 'reading', updatedAt: 100 })
	await putStatus(target, { status: 'finished', reportedAt: 110 }, { subject })
	await postStart(target, 120, { subject })
	row = await db
		.prepare(
			'SELECT status, updated_at AS updatedAt FROM reading_statuses WHERE user_id = ? AND book_id = ?',
		)
		.bind(subject, target)
		.first<{ status: string; updatedAt: number }>()
	assert.deepEqual(row, { status: 'finished', updatedAt: 110 })
})

void test('reportedAt guards stale automatic writes while manual writes always win', async () => {
	const subject = 'reported-at'
	const staleBook = '5'.repeat(64)
	const manualBook = '6'.repeat(64)
	for (const bookId of [staleBook, manualBook])
		await db
			.prepare(
				'INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, ?, ?)',
			)
			.bind(subject, bookId, 'reading', 200)
			.run()

	const stale = await putStatus(
		staleBook,
		{ status: 'finished', reportedAt: 199 },
		{ subject },
	)
	assert.equal(
		(
			(await responseData(stale)) as {
				status: { status: string; updatedAt: number }
			}
		).status.status,
		'reading',
	)
	const equal = await putStatus(
		staleBook,
		{ status: 'finished', reportedAt: 200 },
		{ subject },
	)
	assert.equal(
		((await responseData(equal)) as { status: { status: string } }).status
			.status,
		'finished',
	)
	await db
		.prepare(
			'UPDATE reading_statuses SET status = ?, updated_at = ? WHERE user_id = ? AND book_id = ?',
		)
		.bind('finished', 200, subject, manualBook)
		.run()
	const manual = await putStatus(manualBook, { status: 'reading' }, { subject })
	assert.equal(
		((await responseData(manual)) as { status: { status: string } }).status
			.status,
		'reading',
	)
})

void test('rejects invalid input in the documented order', async () => {
	const badId = await item('PUT', 'xyz', {
		body: '{"status":"finished"}',
		contentType: 'application/json',
	})
	assert.equal(badId.status, 400)
	assert.deepEqual(await responseData(badId), { error: 'invalid book id' })

	const missingOrigin = await item('POST', book, { origin: null })
	assert.equal(missingOrigin.status, 403)
	const wrongOrigin = await item('POST', book, {
		origin: 'https://evil.example',
	})
	assert.equal(wrongOrigin.status, 403)
	const wrongType = await item('PUT', book, {
		body: '{"status":"finished"}',
		contentType: 'text/plain',
	})
	assert.equal(wrongType.status, 415)
	for (const payload of [
		'{',
		'[]',
		'{"status":"done"}',
		'{"status":"finished","reportedAt":-1}',
		'{"status":"finished","reportedAt":1.5}',
		'{"status":"finished","reportedAt":"1"}',
	]) {
		const invalid = await item('PUT', book, {
			body: payload,
			contentType: 'application/json',
		})
		assert.equal(invalid.status, 400, payload)
	}
	const invalidStart = await item('POST', book, {
		body: '{}',
		contentType: 'application/json',
	})
	assert.equal(invalidStart.status, 400)
	const tooLarge = await item('PUT', book, {
		body: JSON.stringify({ status: 'finished', pad: 'x'.repeat(1024) }),
		contentType: 'application/json',
	})
	assert.equal(tooLarge.status, 413)
	const patch = await item('PATCH')
	assert.equal(patch.status, 405)
	assert.equal(patch.headers.get('Allow'), 'POST, PUT, DELETE')
	const getListWrongMethod = await handleReadingStatuses(
		await requestFor('POST', { path: '/api/reading-status' }),
		envFor(),
	)
	assert.equal(getListWrongMethod.status, 405)
	assert.equal(getListWrongMethod.headers.get('Allow'), 'GET')
})

void test('rejects unauthenticated and forbidden requests before other checks', async () => {
	const anonymous = await handleReadingStatus(
		new Request(`https://reader.rrrr.dev/api/reading-status/${book}`, {
			method: 'POST',
		}),
		envFor(),
		book,
	)
	assert.equal(anonymous.status, 401)
	const denied = await handleReadingStatuses(
		await requestFor('GET', {
			email: 'someone@example.com',
			origin: null,
			path: '/api/reading-status',
		}),
		envFor(),
	)
	assert.equal(denied.status, 403)
})

// Each input would change the row if authorization were skipped.
void test('forbidden write emails cannot change a stored status', async () => {
	const subject = 'forbidden-writes'
	const stored = 'c'.repeat(64)
	const absent = 'd'.repeat(64)
	await putStatus(stored, { status: 'finished' }, { subject })
	const rowOf = (bookId: string) =>
		db
			.prepare(
				'SELECT status, updated_at AS updatedAt FROM reading_statuses WHERE user_id = ? AND book_id = ?',
			)
			.bind(subject, bookId)
			.first()
	const before = await rowOf(stored)
	const forbidden = { subject, email: 'someone@example.com' }
	const writes = [
		() => postStart(absent, 1, forbidden),
		() => putStatus(stored, { status: 'reading' }, forbidden),
		() => item('DELETE', stored, forbidden),
	]
	for (const write of writes) {
		assert.equal((await write()).status, 403)
		assert.deepEqual(await rowOf(stored), before)
		assert.equal(await rowOf(absent), null)
	}
})

void test('returns 503 when the database is missing or throws', async () => {
	const missingList = await handleReadingStatuses(
		await requestFor('GET', { origin: null, path: '/api/reading-status' }),
		{ ...envFor(), DB: undefined },
	)
	assert.equal(missingList.status, 503)
	const missingItem = await handleReadingStatus(
		await requestFor('POST'),
		{ ...envFor(), DB: undefined },
		book,
	)
	assert.equal(missingItem.status, 503)
	const throwingDb = {
		prepare: () => {
			throw new Error('d1 unavailable')
		},
	} as unknown as typeof db
	const throwingList = await handleReadingStatuses(
		await requestFor('GET', { origin: null, path: '/api/reading-status' }),
		{ ...envFor(), DB: throwingDb },
	)
	assert.equal(throwingList.status, 503)
	const throwingPut = await handleReadingStatus(
		await requestFor('PUT', {
			body: '{"status":"finished"}',
			contentType: 'application/json',
		}),
		{ ...envFor(), DB: throwingDb },
		book,
	)
	assert.equal(throwingPut.status, 503)
	assert.equal(throwingPut.headers.get('Cache-Control'), 'private, no-store')
	assert.equal(throwingPut.headers.get('X-Content-Type-Options'), 'nosniff')
})

void test('migrates reading positions across the fixed boundary', async () => {
	const separate = createMiniflare()
	try {
		const migrationDb = await separate.getD1Database('DB')
		const files = await migrationFiles()
		await applyMigrations(
			migrationDb,
			files.filter((name) => name < statusMigration),
		)
		for (const [index, updatedAt] of [0, 1796440664, 1796440665].entries())
			await migrationDb
				.prepare(
					'INSERT INTO reading_positions (user_id, book_id, cfi, revision, mutation_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
				)
				.bind(
					'migration-user',
					String(index + 10)
						.repeat(64)
						.slice(0, 64),
					'epubcfi(/6/2!/4/2/1:0)',
					1,
					`00000000-0000-4000-8000-00000000000${index}`,
					updatedAt,
				)
				.run()
		await applyMigrations(migrationDb, [statusMigration])
		const rows = await migrationDb
			.prepare(
				'SELECT status, updated_at AS updatedAt FROM reading_statuses WHERE user_id = ? ORDER BY updated_at',
			)
			.bind('migration-user')
			.all<{ status: string; updatedAt: number }>()
		assert.deepEqual(rows.results, [
			{ status: 'finished', updatedAt: 0 },
			{ status: 'finished', updatedAt: 1796440664 },
			{ status: 'reading', updatedAt: 1796440665 },
		])
		assert.equal(rows.results.length, 3)
	} finally {
		await separate.dispose()
	}
})
