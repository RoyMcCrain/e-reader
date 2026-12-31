import { describe, expect, test } from 'vite-plus/test'

import { loadMockLibrary } from '../../mocks/data.ts'
import { fixtureApiResponse } from './fixture-api.ts'
import { buildLargeLibrary } from './large-library.ts'
import { perfTargets } from './targets.ts'

const origin = 'http://127.0.0.1:4187'
const library = await loadMockLibrary()
const local = await buildLargeLibrary({
	count: 30,
	epub: { pages: 4, pageBytes: 2048 },
})
const localTarget = local.books.find(
	(book) => book.name === perfTargets.large.name,
)!
const sampleId = library.books.find(
	(book) => book.name === '海辺の図書館.epub',
)!.id

const send = (method: string, path: string, body?: unknown) =>
	fixtureApiResponse(
		new Request(`${origin}${path}`, {
			method,
			headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	)

describe('fixtureApiResponse with a large local library', () => {
	const sendLocal = (method: string, path: string) =>
		fixtureApiResponse(new Request(`${origin}${path}`, { method }), local)

	test('serves the synthetic catalog instead of the 12 mock books', async () => {
		const response = await sendLocal('GET', '/api/books')

		const { books } = (await response.json()) as { books: unknown[] }
		expect(books).toHaveLength(30)
	})

	test('revalidates the synthetic catalog with its validator', async () => {
		const first = await sendLocal('GET', '/api/books')
		const etag = first.headers.get('ETag')
		expect(etag).toBeTruthy()

		const unchanged = await fixtureApiResponse(
			new Request(`${origin}/api/books`, {
				headers: { 'If-None-Match': etag! },
			}),
			local,
		)

		expect(unchanged.status).toBe(304)
		expect(await unchanged.text()).toBe('')
	})

	test('serves the target bytes with their content type and HEAD length', async () => {
		const file = local.files.get(localTarget.id)!
		const get = await sendLocal('GET', `/api/books/${localTarget.id}`)
		const head = await sendLocal('HEAD', `/api/books/${localTarget.id}`)

		expect(get.headers.get('Content-Type')).toBe('application/epub+zip')
		expect(new Uint8Array(await get.arrayBuffer())).toEqual(file.body)
		expect(head.status).toBe(200)
		expect(head.headers.get('Content-Length')).toBe(
			String(file.body.byteLength),
		)
	})

	test('keeps unknown book ids and routes as 404', async () => {
		expect(
			(await sendLocal('GET', `/api/books/${'0'.repeat(64)}`)).status,
		).toBe(404)
		expect((await sendLocal('GET', '/api/unknown')).status).toBe(404)
	})
})

describe('fixtureApiResponse', () => {
	test('returns the catalog with the session header', async () => {
		const response = await send('GET', '/api/books')

		expect(response.status).toBe(200)
		expect(response.headers.get('X-Library-Session')).toBe('mock-session')
		const { books } = (await response.json()) as { books: unknown[] }
		expect(books).toHaveLength(12)
	})

	test('serves the book file bytes with their content type', async () => {
		const file = library.files.get(sampleId)!
		const response = await send('GET', `/api/books/${sampleId}`)

		expect(response.status).toBe(200)
		expect(response.headers.get('Content-Type')).toBe(file.contentType)
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(
			new Uint8Array(file.body),
		)
	})

	test('serves a PNG cover for a known book', async () => {
		const response = await send('GET', `/api/books/${sampleId}/cover`)

		expect(response.status).toBe(200)
		expect(response.headers.get('Content-Type')).toBe('image/png')
		expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0)
	})

	test('accepts a position write with the current revision', async () => {
		const current = (await (
			await send('GET', `/api/reading-positions/${sampleId}`)
		).json()) as { position: { revision: number } | null }
		const baseRevision = current.position?.revision ?? 0

		const response = await send('PUT', `/api/reading-positions/${sampleId}`, {
			cfi: 'epubcfi(/6/4)',
			baseRevision,
			mutationId: crypto.randomUUID(),
		})

		expect(response.status).toBe(200)
	})

	test('fails closed for unknown routes and methods', async () => {
		expect((await send('GET', '/api/unknown')).status).toBe(404)
		expect((await send('PUT', '/api/unknown', {})).status).toBe(404)
		expect((await send('DELETE', `/api/books/${sampleId}`)).status).toBe(404)
	})

	test('answers HEAD for the catalog', async () => {
		const response = await send('HEAD', '/api/books')

		expect(response.status).toBe(200)
	})
})
