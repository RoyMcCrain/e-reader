import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'

import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { Miniflare } from 'miniflare'

import { handleReadLater, handleReadLaterItem } from '#server/read-later.ts'

const team = 'read-later-test.cloudflareaccess.com'
const issuer = `https://${team}`
const book = 'a'.repeat(64)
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
				env: { DB: { type: 'd1', name: 'test' } },
			},
		},
	],
})
const originalFetch = globalThis.fetch
let privateKey: CryptoKey
let jwk: Awaited<ReturnType<typeof exportJWK>>
let db: Awaited<ReturnType<typeof miniflare.getD1Database>>

before(async () => {
	const pair = await generateKeyPair('RS256')
	privateKey = pair.privateKey
	jwk = await exportJWK(pair.publicKey)
	Object.assign(jwk, { kid: 'read-later-key', alg: 'RS256', use: 'sig' })
	db = await miniflare.getD1Database('DB')
	for (const migration of [
		'20261116133257_lazy_the_watchers.sql',
		'20261123104135_sudden_gorgon.sql',
		'20261128160202_medical_freak.sql',
	])
		await db.prepare(await readFile(`db/migrations/${migration}`, 'utf8')).run()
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
	ACCESS_AUD: 'read-later-audience',
	ACCESS_ALLOWED_EMAIL: 'owner@example.com',
})

const requestFor = async (
	method: string,
	subject = 'reader',
	origin = 'https://reader.rrrr.dev',
	path = `/api/read-later/${book}`,
	claims: { email?: string; expiration?: number } = {},
) => {
	const now = Math.floor(Date.now() / 1000)
	const token = await new SignJWT({
		email: claims.email ?? 'owner@example.com',
	})
		.setProtectedHeader({ alg: 'RS256', kid: 'read-later-key' })
		.setIssuer(issuer)
		.setAudience('read-later-audience')
		.setSubject(subject)
		.setIssuedAt(now)
		.setExpirationTime(claims.expiration ?? now + 300)
		.sign(privateKey)
	const headers = new Headers({ 'Cf-Access-Jwt-Assertion': token })
	if (method !== 'GET') headers.set('Origin', origin)
	return new Request(`https://reader.rrrr.dev${path}`, { method, headers })
}

const responseData = async (response: Response): Promise<unknown> =>
	response.json()

const item = async (method: string, subject = 'reader', bookId = book) =>
	handleReadLaterItem(
		await requestFor(method, subject, undefined, `/api/read-later/${bookId}`),
		envFor(),
		bookId,
	)

const list = async (subject = 'reader') =>
	handleReadLater(
		await requestFor('GET', subject, undefined, '/api/read-later'),
		envFor(),
	)

void test('saves, lists, re-saves idempotently, and deletes idempotently per subject', async () => {
	assert.deepEqual(await responseData(await list()), { saves: [] })
	const first = await item('PUT')
	assert.equal(first.status, 200)
	const saved = (await responseData(first)) as {
		saved: { bookId: string; savedAt: number }
	}
	assert.equal(saved.saved.bookId, book)
	assert.ok(Number.isSafeInteger(saved.saved.savedAt))
	assert.ok(saved.saved.savedAt > 0)
	assert.deepEqual(await responseData(await list()), {
		saves: [{ bookId: book, savedAt: saved.saved.savedAt }],
	})
	assert.deepEqual(await responseData(await list('other')), { saves: [] })
	const foreign = await item('DELETE', 'other')
	assert.equal(foreign.status, 200)
	assert.deepEqual(await responseData(await list()), {
		saves: [{ bookId: book, savedAt: saved.saved.savedAt }],
	})
	assert.deepEqual(await responseData(await item('DELETE')), { deleted: true })
	assert.deepEqual(await responseData(await item('DELETE')), { deleted: true })
	assert.deepEqual(await responseData(await list()), { saves: [] })
})

void test('lists saves newest first with book id as tie-breaker', async () => {
	const ids = ['1'.repeat(64), '2'.repeat(64), '3'.repeat(64)]
	for (const [index, bookId] of ids.entries())
		await db
			.prepare(
				'INSERT INTO read_later (user_id, book_id, saved_at) VALUES (?, ?, ?)',
			)
			.bind('ordered', bookId, index === 0 ? 50 : 100)
			.run()
	assert.deepEqual(await responseData(await list('ordered')), {
		saves: [
			{ bookId: ids[1], savedAt: 100 },
			{ bookId: ids[2], savedAt: 100 },
			{ bookId: ids[0], savedAt: 50 },
		],
	})
})

void test('rejects bad ids, wrong methods, bad origins, and unauthenticated access', async () => {
	const badId = await handleReadLaterItem(
		await requestFor('PUT', 'reader', undefined, '/api/read-later/xyz'),
		envFor(),
		'xyz',
	)
	assert.equal(badId.status, 400)
	const get = await item('GET')
	assert.equal(get.status, 405)
	assert.equal(get.headers.get('Allow'), 'PUT, DELETE')
	const post = await handleReadLater(
		await requestFor('POST', 'reader', undefined, '/api/read-later'),
		envFor(),
	)
	assert.equal(post.status, 405)
	assert.equal(post.headers.get('Allow'), 'GET')
	const evil = await handleReadLaterItem(
		await requestFor('PUT', 'reader', 'https://evil.example'),
		envFor(),
		book,
	)
	assert.equal(evil.status, 403)
	assert.equal(
		(
			await handleReadLater(
				new Request('https://reader.rrrr.dev/api/read-later'),
				envFor(),
			)
		).status,
		401,
	)
	const expired = await requestFor(
		'GET',
		'reader',
		undefined,
		'/api/read-later',
		{ expiration: Math.floor(Date.now() / 1000) - 1 },
	)
	assert.equal((await handleReadLater(expired, envFor())).status, 401)
	const denied = await requestFor(
		'GET',
		'reader',
		undefined,
		'/api/read-later',
		{ email: 'someone@example.com' },
	)
	assert.equal((await handleReadLater(denied, envFor())).status, 403)
	const noDb = await handleReadLater(
		await requestFor('GET', 'reader', undefined, '/api/read-later'),
		{ ...envFor(), DB: undefined },
	)
	assert.equal(noDb.status, 503)
})
