import { describe, expect, test } from 'vite-plus/test'

import { loadMockLibrary } from '../../mocks/data.ts'
import { fixtureApiResponse } from './fixture-api.ts'

const origin = 'http://127.0.0.1:4187'
const library = await loadMockLibrary()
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
