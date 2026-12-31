import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, beforeEach, test } from 'node:test'

import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { Miniflare } from 'miniflare'

import { handleLibrary, type LibraryEnv } from '#server/library.ts'

const team = 'library-edits-test.cloudflareaccess.com'
const issuer = `https://${team}`
const origin = 'https://reader.rrrr.dev'
const ids = {
	a: 'a'.repeat(64),
	b: 'b'.repeat(64),
	c: 'c'.repeat(64),
	d: 'd'.repeat(64),
}
const manifest = {
	books: [
		{
			id: ids.a,
			name: 'A.epub',
			format: 'epub',
			size: 4,
			series: '星の旅',
			author: '星野 文',
			genre: 'manga',
		},
		{
			id: ids.b,
			name: 'B.epub',
			format: 'epub',
			size: 4,
			series: '星の旅',
			authors: ['佐藤 凛'],
		},
		{ id: ids.c, name: 'C.zip', format: 'zip', size: 4, series: '月の森' },
		{ id: ids.d, name: 'D.zip', format: 'zip', size: 4 },
	],
}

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
let jwk: Awaited<ReturnType<typeof exportJWK>>
let db: Awaited<ReturnType<typeof miniflare.getD1Database>>
let books: Awaited<ReturnType<typeof miniflare.getR2Bucket>>

before(async () => {
	const pair = await generateKeyPair('RS256')
	privateKey = pair.privateKey
	jwk = await exportJWK(pair.publicKey)
	Object.assign(jwk, { kid: 'edit-key', alg: 'RS256', use: 'sig' })
	db = await miniflare.getD1Database('DB')
	books = await miniflare.getR2Bucket('BOOKS')
	for (const migration of [
		'20261116133257_lazy_the_watchers.sql',
		'20261123104135_sudden_gorgon.sql',
		'20261128160202_medical_freak.sql',
		'20261129135712_series_read_later.sql',
		'20261130124106_keen_black_panther.sql',
	])
		await db.prepare(await readFile(`db/migrations/${migration}`, 'utf8')).run()
	await books.put(`books/${ids.a}.epub`, new TextEncoder().encode('a'))
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : input.toString()
		return url === `${issuer}/cdn-cgi/access/certs`
			? Promise.resolve(new Response(JSON.stringify({ keys: [jwk] })))
			: originalFetch(input, init)
	}) as typeof fetch
})

beforeEach(async () => {
	await books.put('library.json', JSON.stringify(manifest))
	await db.batch([
		db.prepare('DROP TRIGGER IF EXISTS reject_saved_series_move'),
		db.prepare('DELETE FROM library_book_edits'),
		db.prepare('DELETE FROM read_later_series'),
		db.prepare(
			"UPDATE library_edit_state SET revision = 'initial' WHERE id = 1",
		),
	])
})

after(async () => {
	globalThis.fetch = originalFetch
	await miniflare.dispose()
})

const envFor = (overrides: Partial<LibraryEnv> = {}): LibraryEnv => ({
	DB: db,
	BOOKS: books as unknown as LibraryEnv['BOOKS'],
	ACCESS_TEAM_DOMAIN: team,
	ACCESS_AUD: 'edit-audience',
	ACCESS_ALLOWED_EMAIL: 'owner@example.com',
	...overrides,
})

const tokenFor = async (email = 'owner@example.com') => {
	const now = Math.floor(Date.now() / 1000)
	return new SignJWT({ email })
		.setProtectedHeader({ alg: 'RS256', kid: 'edit-key' })
		.setIssuer(issuer)
		.setAudience('edit-audience')
		.setSubject('owner')
		.setIssuedAt(now)
		.setExpirationTime(now + 300)
		.sign(privateKey)
}

const patchRequest = async (
	body: unknown,
	options: { email?: string; origin?: string | null; type?: string } = {},
) => {
	const headers = new Headers({
		'Cf-Access-Jwt-Assertion': await tokenFor(options.email),
		'Content-Type': options.type ?? 'application/json',
	})
	if (options.origin !== null) headers.set('Origin', options.origin ?? origin)
	return new Request(`${origin}/api/books`, {
		method: 'PATCH',
		headers,
		body: typeof body === 'string' ? body : JSON.stringify(body),
	})
}

const getBooksResponse = async (etag?: string) => {
	const headers = new Headers({ 'Cf-Access-Jwt-Assertion': await tokenFor() })
	if (etag) headers.set('If-None-Match', etag)
	return handleLibrary(
		new Request(`${origin}/api/books`, { headers }),
		envFor(),
	)
}

const getBooks = async () => {
	const response = await getBooksResponse()
	return (await response.json()) as { books: Record<string, unknown>[] }
}

const byId = (list: Record<string, unknown>[], id: string) =>
	list.find((book) => book.id === id)

const seriesRows = async (user: string) =>
	(
		await db
			.prepare(
				'SELECT series, saved_at AS savedAt FROM read_later_series WHERE user_id = ? ORDER BY series',
			)
			.bind(user)
			.all<{ series: string; savedAt: number }>()
	).results

const editBooks = async (
	bookIds: string[],
	changes: Record<string, unknown>,
	env: Partial<LibraryEnv> = {},
) =>
	handleLibrary(
		await patchRequest({ kind: 'books', ids: bookIds, changes }),
		envFor(env),
	)

void test('revalidates the list across manifest and D1 edit revisions', async () => {
	const first = await getBooksResponse()
	assert.equal(first.status, 200)
	const etag = first.headers.get('ETag')
	assert.ok(etag)

	const unchanged = await getBooksResponse(etag)
	assert.equal(unchanged.status, 304)
	assert.equal(await unchanged.text(), '')

	const edit = await editBooks([ids.a], { genre: 'novel' })
	assert.equal(edit.status, 200)
	const changed = await getBooksResponse(etag)
	assert.equal(changed.status, 200)
	assert.notEqual(changed.headers.get('ETag'), etag)
	assert.equal(
		byId(
			((await changed.json()) as { books: Record<string, unknown>[] }).books,
			ids.a,
		)?.genre,
		'novel',
	)
	const revalidated = await getBooksResponse(changed.headers.get('ETag') ?? '')
	assert.equal(revalidated.status, 304)
})

void test('edits are stored in D1 only and overlay the GET list without touching the manifest', async () => {
	const result = await editBooks([ids.a], {
		name: 'Renamed.epub',
		genre: 'novel',
		series: '新しい星',
	})
	assert.equal(result.status, 200)
	assert.equal(result.headers.get('Cache-Control'), 'private, no-store')
	assert.match(result.headers.get('X-Library-Session') ?? '', /^[0-9a-f]{64}$/)
	const body = (await result.json()) as { books: Record<string, unknown>[] }
	const edited = byId(body.books, ids.a)
	assert.equal(edited?.name, 'Renamed.epub')
	assert.equal(edited?.genre, 'novel')
	assert.equal(edited?.series, '新しい星')
	assert.equal(edited?.author, '星野 文')
	const listed = await getBooks()
	assert.deepEqual(byId(listed.books, ids.a), edited)
	const stored = await books.get('library.json')
	assert.equal(await stored?.text(), JSON.stringify(manifest))
})

void test('clears explicit empty values and replaces authors while removing the legacy author', async () => {
	await editBooks([ids.a], { genre: '', series: '' })
	await editBooks([ids.a], { authors: ['星野 文', '高橋 絵'] })
	const edited = byId((await getBooks()).books, ids.a)
	assert.equal(edited?.genre, undefined)
	assert.equal(edited?.series, undefined)
	assert.equal(edited?.author, undefined)
	assert.deepEqual(edited?.authors, ['星野 文', '高橋 絵'])
	await editBooks([ids.a], { authors: [] })
	assert.equal(byId((await getBooks()).books, ids.a)?.authors, undefined)
})

void test('rejects unknown ids with 404 and leaves every edit unchanged', async () => {
	const before = await getBooks()
	const result = await editBooks([ids.a, 'e'.repeat(64)], {
		genre: 'practical',
	})
	assert.equal(result.status, 404)
	assert.deepEqual(await getBooks(), before)
})

void test('serves the stored manifest when D1 is not bound', async () => {
	const result = await handleLibrary(
		new Request(`${origin}/api/books`, {
			headers: { 'Cf-Access-Jwt-Assertion': await tokenFor() },
		}),
		envFor({ DB: undefined }),
	)
	assert.equal(result.status, 200)
	const listed = (await result.json()) as { books: Record<string, unknown>[] }
	assert.equal(byId(listed.books, ids.a)?.genre, 'manga')
})

void test('rejects bad origin, content type, body size, unknown fields and unauthenticated or non-owner access', async () => {
	const cross = await handleLibrary(
		await patchRequest(
			{ kind: 'books', ids: [ids.a], changes: { genre: 'novel' } },
			{ origin: 'https://evil.example' },
		),
		envFor(),
	)
	assert.equal(cross.status, 403)
	const missingOrigin = await handleLibrary(
		await patchRequest(
			{ kind: 'books', ids: [ids.a], changes: { genre: 'novel' } },
			{ origin: null },
		),
		envFor(),
	)
	assert.equal(missingOrigin.status, 403)
	const plain = await handleLibrary(
		await patchRequest(
			{ kind: 'books', ids: [ids.a], changes: { genre: 'novel' } },
			{ type: 'text/plain' },
		),
		envFor(),
	)
	assert.equal(plain.status, 415)
	const unknownField = await editBooks([ids.a], { title: 'x' })
	assert.equal(unknownField.status, 400)
	const large = await handleLibrary(
		await patchRequest('x'.repeat(100 * 1024 + 1)),
		envFor(),
	)
	assert.equal(large.status, 413)
	const anonymous = await handleLibrary(
		new Request(`${origin}/api/books`, {
			method: 'PATCH',
			headers: { Origin: origin, 'Content-Type': 'application/json' },
			body: '{}',
		}),
		envFor(),
	)
	assert.equal(anonymous.status, 401)
	const denied = await handleLibrary(
		await patchRequest(
			{ kind: 'books', ids: [ids.a], changes: { genre: 'novel' } },
			{ email: 'other@example.com' },
		),
		envFor(),
	)
	assert.equal(denied.status, 403)
})

void test('reports 503 when D1 is unavailable for writes', async () => {
	const result = await editBooks([ids.a], { genre: 'novel' }, { DB: undefined })
	assert.equal(result.status, 503)
})

void test('advertises GET, HEAD and PATCH on the books list', async () => {
	const post = await handleLibrary(
		new Request(`${origin}/api/books`, {
			method: 'POST',
			headers: { 'Cf-Access-Jwt-Assertion': await tokenFor() },
		}),
		envFor(),
	)
	assert.equal(post.status, 405)
	assert.equal(post.headers.get('Allow'), 'GET, HEAD, PATCH')
})

void test('renames a series for all its volumes and moves saved series without losing the newer timestamp', async () => {
	const seriesBook = 'e'.repeat(64)
	await books.put(
		'library.json',
		JSON.stringify({
			books: [
				...manifest.books,
				{
					id: seriesBook,
					name: 'E.epub',
					format: 'epub',
					size: 4,
					series: '旧名',
				},
			],
		}),
	)
	await db
		.prepare(
			'INSERT INTO read_later_series (user_id, series, saved_at) VALUES (?, ?, ?)',
		)
		.bind('renamer', '旧名', 100)
		.run()
	const renamed = await handleLibrary(
		await patchRequest({ kind: 'rename-series', from: '旧名', to: '改名後' }),
		envFor(),
	)
	assert.equal(renamed.status, 200)
	const body = (await renamed.json()) as { books: Record<string, unknown>[] }
	assert.equal(byId(body.books, seriesBook)?.series, '改名後')
	assert.equal(byId(body.books, ids.c)?.series, '月の森')
	assert.deepEqual(await seriesRows('renamer'), [
		{ series: '改名後', savedAt: 100 },
	])
})

void test('refuses a rename into an existing series with 409 and an unknown source with 404', async () => {
	await editBooks([ids.d], { series: '既存の宛先' })
	const conflict = await handleLibrary(
		await patchRequest({
			kind: 'rename-series',
			from: '月の森',
			to: '既存の宛先',
		}),
		envFor(),
	)
	assert.equal(conflict.status, 409)
	const missing = await handleLibrary(
		await patchRequest({ kind: 'rename-series', from: '不在', to: '別の名' }),
		envFor(),
	)
	assert.equal(missing.status, 404)
	const same = await handleLibrary(
		await patchRequest({
			kind: 'rename-series',
			from: '月の森',
			to: '月の森 ',
		}),
		envFor(),
	)
	assert.equal(same.status, 400)
})

void test('keeps the newer saved timestamp when the old and new saved series both exist', async () => {
	const seriesBook = 'f'.repeat(64)
	await books.put(
		'library.json',
		JSON.stringify({
			books: [
				{
					id: seriesBook,
					name: 'F.epub',
					format: 'epub',
					size: 4,
					series: '古い',
				},
			],
		}),
	)
	await db
		.prepare(
			'INSERT INTO read_later_series (user_id, series, saved_at) VALUES (?, ?, ?)',
		)
		.bind('keeper', '古い', 300)
		.run()
	await db
		.prepare(
			'INSERT INTO read_later_series (user_id, series, saved_at) VALUES (?, ?, ?)',
		)
		.bind('keeper', '新しい', 100)
		.run()
	const renamed = await handleLibrary(
		await patchRequest({ kind: 'rename-series', from: '古い', to: '新しい' }),
		envFor(),
	)
	assert.equal(renamed.status, 200)
	assert.deepEqual(await seriesRows('keeper'), [
		{ series: '新しい', savedAt: 300 },
	])
})

void test('rolls back the volume updates if moving the saved series fails', async () => {
	await db
		.prepare('INSERT INTO read_later_series VALUES (?, ?, ?)')
		.bind('rollback-owner', '月の森', 150)
		.run()
	await db
		.prepare(`CREATE TRIGGER reject_saved_series_move BEFORE INSERT ON read_later_series
			WHEN NEW.series = '移行不可' BEGIN SELECT RAISE(ABORT, 'cannot move save'); END`)
		.run()
	const result = await handleLibrary(
		await patchRequest({
			kind: 'rename-series',
			from: '月の森',
			to: '移行不可',
		}),
		envFor(),
	)
	assert.equal(result.status, 503)
	assert.equal(byId((await getBooks()).books, ids.c)?.series, '月の森')
	assert.deepEqual(await seriesRows('rollback-owner'), [
		{ series: '月の森', savedAt: 150 },
	])
})

void test('rejects duplicate or empty id lists with 400 and writes nothing', async () => {
	const before = await getBooks()
	const duplicate = await handleLibrary(
		await patchRequest({
			kind: 'books',
			ids: [ids.a, ids.a],
			changes: { genre: 'practical' },
		}),
		envFor(),
	)
	assert.equal(duplicate.status, 400)
	const empty = await handleLibrary(
		await patchRequest({
			kind: 'books',
			ids: [],
			changes: { genre: 'practical' },
		}),
		envFor(),
	)
	assert.equal(empty.status, 400)
	assert.deepEqual(await getBooks(), before)
})

void test('lists, sorts and downloads the edited file name while R2 keeps the stored object and manifest', async () => {
	const edited = await editBooks([ids.a], { name: '改名後.epub' })
	assert.equal(edited.status, 200)
	assert.equal(byId((await getBooks()).books, ids.a)?.name, '改名後.epub')
	const download = await handleLibrary(
		new Request(`${origin}/api/books/${ids.a}`, {
			headers: { 'Cf-Access-Jwt-Assertion': await tokenFor() },
		}),
		envFor(),
	)
	assert.equal(download.status, 200)
	assert.equal(
		download.headers.get('Content-Disposition'),
		"attachment; filename*=UTF-8''%E6%94%B9%E5%90%8D%E5%BE%8C.epub",
	)
	assert.equal(await download.text(), 'a')
	const stored = await books.get('library.json')
	assert.equal(await stored?.text(), JSON.stringify(manifest))
})

void test('downloads keep working with the stored name when the edit database is unavailable', async () => {
	const broken = {
		prepare: () => {
			throw new Error('d1 unavailable')
		},
		batch: () => Promise.reject(new Error('d1 unavailable')),
	} as unknown as LibraryEnv['DB']
	const download = await handleLibrary(
		new Request(`${origin}/api/books/${ids.a}`, {
			headers: { 'Cf-Access-Jwt-Assertion': await tokenFor() },
		}),
		envFor({ DB: broken }),
	)
	assert.equal(download.status, 200)
	assert.equal(
		download.headers.get('Content-Disposition'),
		"attachment; filename*=UTF-8''A.epub",
	)
})

void test('rejects a file name with the wrong extension or a blank base with 400 and no stored edit', async () => {
	const before = await getBooks()
	for (const name of ['改名後.zip', '改名後', '.epub', '   .epub']) {
		const result = await editBooks([ids.a], { name })
		assert.equal(result.status, 400, name)
	}
	assert.deepEqual(await getBooks(), before)
	const stored = await db
		.prepare('SELECT COUNT(*) AS count FROM library_book_edits')
		.first<{ count: number }>()
	assert.equal(stored?.count, 0)
})
