import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'

import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { Miniflare } from 'miniflare'

import type { LibraryEnv } from '#server/library.ts'
import { handleMcp } from '#server/mcp.ts'
import { handleReadingStatuses } from '#server/reading-status.ts'

const team = 'mcp-d1-test.cloudflareaccess.com'
const issuer = `https://${team}`
const audience = 'mcp-d1-audience'
const mcpAudience = 'mcp-d1-mcp-audience'
const owner = 'owner@example.com'
const host = 'https://reader-mcp.rrrr.dev'
const subject = 'mcp-d1-user'
const bookIds = {
	recent: 'a'.repeat(64),
	read: 'b'.repeat(64),
	saved: 'c'.repeat(64),
	stale: 'd'.repeat(64),
	shelf: 'e'.repeat(64),
	combined: '1'.repeat(64),
}
const cfi = 'epubcfi(/6/2!/4/2/1:0)'

const miniflare = new Miniflare({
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
				env: {
					DB: { type: 'd1', name: 'test' },
					BOOKS: { type: 'r2', name: 'test' },
				},
			},
		},
	],
})
const originalFetch = globalThis.fetch
let privateKey: CryptoKey
let db: Awaited<ReturnType<typeof miniflare.getD1Database>>
let books: Awaited<ReturnType<typeof miniflare.getR2Bucket>>

const applyMigrations = async () => {
	const files = (await readdir('db/migrations'))
		.filter((name) => name.endsWith('.sql'))
		.sort()
	for (const file of files)
		await db.prepare(await readFile(`db/migrations/${file}`, 'utf8')).run()
}

const library = (entries: Record<string, unknown>[]) => ({
	books: entries,
})

const bookEntry = (
	id: string,
	name: string,
	extra: Record<string, unknown> = {},
) => ({
	id,
	name,
	format: 'epub',
	size: 10,
	uploadedAt: '2026-01-02T03:04:05Z',
	...extra,
})

before(async () => {
	const pair = await generateKeyPair('RS256')
	privateKey = pair.privateKey
	const jwk = await exportJWK(pair.publicKey)
	Object.assign(jwk, { kid: 'mcp-d1-key', alg: 'RS256', use: 'sig' })
	db = await miniflare.getD1Database('DB')
	books = await miniflare.getR2Bucket('BOOKS')
	await applyMigrations()
	await books.put(
		'library.json',
		JSON.stringify(
			library([
				bookEntry(bookIds.recent, 'Alpha.epub', {
					series: '星の旅',
					author: '星野 文',
				}),
				bookEntry(bookIds.read, 'Beta.epub', {
					series: '星の旅',
					genre: 'novel',
				}),
				bookEntry(bookIds.saved, 'Gamma.epub', { genre: 'manga' }),
				bookEntry(bookIds.shelf, 'Delta.epub'),
				bookEntry(bookIds.combined, 'Epsilon.epub'),
			]),
		),
	)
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

const env = (): LibraryEnv => ({
	DB: db,
	BOOKS: books as unknown as LibraryEnv['BOOKS'],
	ACCESS_TEAM_DOMAIN: team,
	ACCESS_AUD: audience,
	ACCESS_MCP_AUD: mcpAudience,
	ACCESS_ALLOWED_EMAIL: owner,
})

const token = async (aud: string, lifetime = 300) => {
	const now = Math.floor(Date.now() / 1000)
	return new SignJWT({ email: owner })
		.setProtectedHeader({ alg: 'RS256', kid: 'mcp-d1-key' })
		.setIssuer(issuer)
		.setAudience(aud)
		.setSubject(subject)
		.setIssuedAt(now)
		.setExpirationTime(now + lifetime)
		.sign(privateKey)
}

// Each JSON-RPC call is a real POST to /mcp that goes through the handler.
const rpc = async (method: string, params: Record<string, unknown> = {}) => {
	const response = await handleMcp(
		new Request(`${host}/mcp`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Accept: 'application/json, text/event-stream',
				'Cf-Access-Jwt-Assertion': await token(mcpAudience, 14 * 86_400),
			},
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		}),
		env(),
	)
	const text = await response.text()
	const data = text.startsWith('{')
		? text
		: text
				.split('\n')
				.find((line) => line.startsWith('data: '))!
				.slice(6)
	return JSON.parse(data) as {
		result?: Record<string, unknown>
		error?: { message: string }
	}
}

const call = async (name: string, args: Record<string, unknown>) => {
	const reply = await rpc('tools/call', { name, arguments: args })
	return reply.result as {
		isError?: boolean
		structuredContent: Record<string, unknown>
	}
}

void test('initialize and tools/list expose exactly the seven tools', async () => {
	const initialized = await rpc('initialize', {
		protocolVersion: '2026-07-28',
		capabilities: {},
		clientInfo: { name: 'test', version: '1.0.0' },
	})
	assert.equal(initialized.error, undefined)
	const listed = await rpc('tools/list')
	assert.ok(listed.result)
	const tools = listed.result.tools as { name: string }[]
	const names = tools.map((tool) => tool.name)
	assert.deepEqual(names.sort(), [
		'get_book',
		'list_read_later',
		'list_recent_books',
		'search_books',
		'set_book_read_later',
		'set_reading_status',
		'set_series_read_later',
	])
})

void test('search filters by series and pages with a total', async () => {
	const page = await call('search_books', {
		series: '星の旅',
		limit: 1,
		sort: 'title',
	})
	assert.equal(page.isError, undefined)
	assert.equal(page.structuredContent.total, 2)
	assert.equal((page.structuredContent.books as unknown[]).length, 1)
	const second = await call('search_books', {
		series: '星の旅',
		limit: 1,
		offset: 1,
		sort: 'title',
	})
	assert.equal(
		(second.structuredContent.books as { title: string }[])[0]?.title,
		'Beta',
	)
})

void test('a status write is visible through the existing API for the same subject', async () => {
	const write = await call('set_reading_status', {
		bookId: bookIds.read,
		status: 'finished',
	})
	assert.equal(write.isError, undefined)
	const listed = await handleReadingStatuses(
		new Request(`${host}/api/reading-status`, {
			headers: { 'Cf-Access-Jwt-Assertion': await token(audience) },
		}),
		env(),
	)
	const { statuses } = (await listed.json()) as {
		statuses: { bookId: string; status: string }[]
	}
	assert.deepEqual(
		statuses.find((row) => row.bookId === bookIds.read),
		{ bookId: bookIds.read, status: 'finished' },
	)
})

void test('read-later book and series round trip with ISO times', async () => {
	await call('set_book_read_later', { bookId: bookIds.saved, saved: true })
	await call('set_series_read_later', { series: '星の旅', saved: true })
	const listed = await call('list_read_later', {})
	const data = listed.structuredContent as {
		books: { id: string; savedAt: string }[]
		series: { series: string; savedAt: string }[]
	}
	assert.equal(data.books[0]?.id, bookIds.saved)
	assert.match(
		data.books[0]!.savedAt,
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u,
	)
	assert.equal(data.series[0]?.series, '星の旅')
	await call('set_book_read_later', { bookId: bookIds.saved, saved: false })
	await call('set_series_read_later', { series: '星の旅', saved: false })
	const cleared = await call('list_read_later', {})
	assert.deepEqual(cleared.structuredContent, { books: [], series: [] })
})

void test('a write to an unknown book is rejected and writes nothing', async () => {
	const unknown = 'f'.repeat(64)
	const rejected = await call('set_book_read_later', {
		bookId: unknown,
		saved: true,
	})
	assert.equal(rejected.isError, true)
	const rows = await db
		.prepare('SELECT COUNT(*) AS count FROM read_later WHERE book_id = ?')
		.bind(unknown)
		.first<{ count: number }>()
	assert.equal(rows?.count, 0)
	const status = await call('set_reading_status', {
		bookId: unknown,
		status: 'reading',
	})
	assert.equal(status.isError, true)
	const series = await call('set_series_read_later', {
		series: '存在しないシリーズ',
		saved: true,
	})
	assert.equal(series.isError, true)
	const { count } = (await db
		.prepare(
			'SELECT (SELECT COUNT(*) FROM reading_statuses WHERE book_id = ?) + (SELECT COUNT(*) FROM read_later_series WHERE series = ?) AS count',
		)
		.bind(unknown, '存在しないシリーズ')
		.first<{ count: number }>())!
	assert.equal(count, 0)
})

void test('recent books are newest first and skip books missing from the library', async () => {
	await db
		.prepare(
			'INSERT INTO reading_positions (user_id, book_id, cfi, revision, mutation_id, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
		)
		.bind(
			subject,
			bookIds.recent,
			cfi,
			'00000000-0000-4000-8000-000000000001',
			100,
		)
		.run()
	await db
		.prepare(
			'INSERT INTO reading_positions (user_id, book_id, cfi, revision, mutation_id, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
		)
		.bind(
			subject,
			bookIds.shelf,
			cfi,
			'00000000-0000-4000-8000-000000000002',
			200,
		)
		.run()
	await db
		.prepare(
			'INSERT INTO reading_positions (user_id, book_id, cfi, revision, mutation_id, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
		)
		.bind(
			subject,
			'z'.repeat(64),
			cfi,
			'00000000-0000-4000-8000-000000000003',
			300,
		)
		.run()
	const recent = await call('list_recent_books', { limit: 5 })
	const ids = (recent.structuredContent.books as { id: string }[]).map(
		(book) => book.id,
	)
	assert.deepEqual(ids, [bookIds.shelf, bookIds.recent])
	const body = JSON.stringify(recent)
	assert.equal(body.includes('cfi'), false)
})

void test('get_book combines the status, the save and the last read time', async () => {
	const bookId = bookIds.combined
	await call('set_reading_status', { bookId, status: 'reading' })
	await call('set_book_read_later', { bookId, saved: true })
	await db
		.prepare(
			'INSERT INTO reading_positions (user_id, book_id, cfi, revision, mutation_id, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
		)
		.bind(subject, bookId, cfi, '00000000-0000-4000-8000-000000000004', 50)
		.run()
	const book = await call('get_book', { bookId })
	assert.deepEqual(book.structuredContent, {
		id: bookId,
		title: 'Epsilon',
		format: 'epub',
		status: 'reading',
		uploadedAt: '2026-01-02T03:04:05Z',
		savedForLater: true,
		lastReadAt: '1970-01-01T00:00:50.000Z',
	})
	await call('set_reading_status', { bookId, status: 'unread' })
	const reset = await call('get_book', { bookId })
	assert.equal(reset.structuredContent.status, 'unread')
})

void test('a save for a book that left the library can still be removed', async () => {
	await db
		.prepare(
			'INSERT INTO read_later (user_id, book_id, saved_at) VALUES (?, ?, 1)',
		)
		.bind(subject, bookIds.stale)
		.run()
	const removed = await call('set_book_read_later', {
		bookId: bookIds.stale,
		saved: false,
	})
	assert.equal(removed.isError, undefined)
	const row = await db
		.prepare('SELECT 1 FROM read_later WHERE book_id = ?')
		.bind(bookIds.stale)
		.first()
	assert.equal(row, null)
})
