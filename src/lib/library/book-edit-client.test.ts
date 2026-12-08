import { describe, expect, test, vi, afterEach } from 'vite-plus/test'

import { saveBookEdit, editFailureMessage } from './book-edit-client'

const id = 'a'.repeat(64)

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('editFailureMessage', () => {
	test('explains the forbidden, conflict, and unavailable outcomes in Japanese', () => {
		expect(editFailureMessage(403)).toContain('所有者')
		expect(editFailureMessage(409)).toContain('別の変更')
		expect(editFailureMessage(503)).toContain('利用できません')
		expect(editFailureMessage(500)).toContain('保存できませんでした')
	})
})

describe('saveBookEdit', () => {
	test('sends a JSON PATCH and returns the books the server committed', async () => {
		const books = [
			{ id, name: 'A.epub', format: 'epub', size: 4, genre: 'novel' },
		]
		const fetchMock = vi.fn(async () => Response.json({ books }))
		vi.stubGlobal('fetch', fetchMock)
		const result = await saveBookEdit({
			kind: 'books',
			ids: [id],
			changes: { genre: 'novel' },
		})
		expect(result).toEqual({ ok: true, books })
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/books',
			expect.objectContaining({
				method: 'PATCH',
				credentials: 'same-origin',
				headers: { 'Content-Type': 'application/json' },
			}),
		)
	})

	test('reports the status code for a rejected save without throwing', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('x', { status: 409 })),
		)
		const result = await saveBookEdit({
			kind: 'rename-series',
			from: 'a',
			to: 'b',
		})
		expect(result).toEqual({ ok: false, status: 409 })
	})
})

describe('saveBookEdit and the shared catalog', () => {
	test('a committed save is what the next authorized read returns, with no list GET', async () => {
		vi.stubGlobal('window', {})
		const committed = {
			id,
			name: 'A.epub',
			format: 'epub',
			size: 4,
			genre: 'novel',
		}
		const methods: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				const method = init?.method ?? 'GET'
				methods.push(method)
				const headers = { 'X-Library-Session': 'session-a' }
				if (method === 'PATCH')
					return Response.json({ books: [committed] }, { headers })
				return new Response(null, { headers })
			}),
		)
		vi.resetModules()
		const { saveBookEdit: save } = await import('./book-edit-client')
		const { readCatalog } = await import('./catalog')
		await save({ kind: 'books', ids: [id], changes: { genre: 'novel' } })
		const next = await readCatalog(new AbortController().signal)
		expect(next).toEqual({ ok: true, books: [committed] })
		expect(methods).toEqual(['PATCH', 'HEAD'])
	})
})

describe('saveBookEdit access denial and invalid payloads', () => {
	const valid = { id, name: 'A.epub', format: 'epub', size: 4 }
	const headers = { 'X-Library-Session': 'session-a' }
	const erroringBody = () =>
		new ReadableStream({
			cancel: () => Promise.reject(new Error('cancel failed')),
		})

	test('a denied PATCH with a failing body cancel still clears the cache and notifies screens', async () => {
		vi.stubGlobal('window', {})
		const methods: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				const method = init?.method ?? 'GET'
				methods.push(method)
				if (method === 'PATCH')
					return new Response(erroringBody(), { status: 403 })
				return Response.json({ books: [valid] }, { headers })
			}),
		)
		vi.resetModules()
		const { saveBookEdit: save } = await import('./book-edit-client')
		const { readCatalog } = await import('./catalog')
		const { subscribeCatalogDenied } = await import('./catalog-access')
		const notified = vi.fn()
		subscribeCatalogDenied(notified)
		await readCatalog(new AbortController().signal)
		const result = await save({ kind: 'books', ids: [id], changes: {} })
		expect(result).toEqual({ ok: false, status: 403 })
		expect(notified).toHaveBeenCalledOnce()
		methods.length = 0
		expect(await readCatalog(new AbortController().signal)).toEqual({
			ok: true,
			books: [valid],
		})
		expect(methods).toEqual(['GET'])
	})

	test('a non-JSON PATCH success clears the pre-edit cache instead of keeping it', async () => {
		vi.stubGlobal('window', {})
		const methods: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				const method = init?.method ?? 'GET'
				methods.push(method)
				if (method === 'PATCH') return new Response('<html>', { headers })
				return Response.json({ books: [valid] }, { headers })
			}),
		)
		vi.resetModules()
		const { saveBookEdit: save } = await import('./book-edit-client')
		const { readCatalog } = await import('./catalog')
		await readCatalog(new AbortController().signal)
		expect(await save({ kind: 'books', ids: [id], changes: {} })).toEqual({
			ok: false,
			status: 200,
		})
		methods.length = 0
		expect(await readCatalog(new AbortController().signal)).toEqual({
			ok: true,
			books: [valid],
		})
		expect(methods).toEqual(['GET'])
	})
})

describe('saveBookEdit superseded by a session change', () => {
	const valid = { id, name: 'A.epub', format: 'epub', size: 4 }
	const committed = { ...valid, genre: 'novel' }
	const headers = { 'X-Library-Session': 'session-a' }

	const deferredSave = async () => {
		vi.stubGlobal('window', {})
		let finishPatch!: (response: Response) => void
		const patch = new Promise<Response>((resolve) => {
			finishPatch = resolve
		})
		const methods: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				const method = init?.method ?? 'GET'
				methods.push(method)
				if (method === 'PATCH') return patch
				return Response.json({ books: [valid] }, { headers })
			}),
		)
		vi.resetModules()
		const client = await import('./book-edit-client')
		const catalog = await import('./catalog')
		const pending = client.saveBookEdit({
			kind: 'books',
			ids: [id],
			changes: { genre: 'novel' },
		})
		return { methods, pending, finishPatch, catalog }
	}

	test('an in-flight save denied meanwhile delivers no books and seeds no cache', async () => {
		const { methods, pending, finishPatch, catalog } = await deferredSave()
		catalog.clearCatalog('auth')
		finishPatch(Response.json({ books: [committed] }, { headers }))
		expect(await pending).toEqual({ ok: false, status: 200 })
		methods.length = 0
		expect(await catalog.readCatalog(new AbortController().signal)).toEqual({
			ok: true,
			books: [valid],
		})
		expect(methods).toEqual(['GET'])
	})

	test('a normal read finishing during a save does not block its commit', async () => {
		const { methods, pending, finishPatch, catalog } = await deferredSave()
		expect(await catalog.readCatalog(new AbortController().signal)).toEqual({
			ok: true,
			books: [valid],
		})
		finishPatch(Response.json({ books: [committed] }, { headers }))
		expect(await pending).toEqual({ ok: true, books: [committed] })
		expect(methods).toEqual(['PATCH', 'GET'])
	})
})

describe('saveBookEdit with a malformed committed body', () => {
	test('does not cache the malformed books as trusted', async () => {
		vi.stubGlobal('window', {})
		const valid = { id, name: 'A.epub', format: 'epub', size: 4 }
		const methods: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				const method = init?.method ?? 'GET'
				methods.push(method)
				const headers = { 'X-Library-Session': 'session-a' }
				if (method === 'PATCH')
					return Response.json({ books: [{ id: 'not-an-id' }] }, { headers })
				if (method === 'HEAD') return new Response(null, { headers })
				return Response.json({ books: [valid] }, { headers })
			}),
		)
		vi.resetModules()
		const { saveBookEdit: save } = await import('./book-edit-client')
		const { readCatalog } = await import('./catalog')
		const result = await save({ kind: 'books', ids: [id], changes: {} })
		expect(result).toEqual({ ok: false, status: 200 })
		methods.length = 0
		expect(await readCatalog(new AbortController().signal)).toEqual({
			ok: true,
			books: [valid],
		})
		expect(methods).toEqual(['GET'])
	})
})
