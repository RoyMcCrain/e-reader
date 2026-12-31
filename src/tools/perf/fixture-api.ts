import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { getResponse, http, HttpResponse } from 'msw'
import type { Plugin } from 'vite'

import type { MockLibrary } from '../../mocks/data.ts'
import { loadMockLibrary } from '../../mocks/data.ts'
import { handlers } from '../../mocks/handlers.ts'

const maxBodyBytes = 64 * 1024
const origin = 'http://127.0.0.1'
const catalogHeaders = {
	'X-Library-Session': 'mock-session',
	'Cache-Control': 'private, no-store',
}

// 1x1 PNG, the same pixel used by the mock library.
const pixelBase64 =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII='
const pixel = Uint8Array.from(atob(pixelBase64), (char) => char.charCodeAt(0))

const pixelResponse = (exists: boolean) =>
	exists
		? new HttpResponse(pixel, { headers: { 'Content-Type': 'image/png' } })
		: HttpResponse.text('Not found', { status: 404 })

// Covers come from the pixel, so the benchmark never requests missing covers.
const coverHandler = http.get('*/api/books/:id/cover', async ({ params }) => {
	const library = await loadMockLibrary()
	return pixelResponse(
		library.books.some((book) => book.id === String(params.id)),
	)
})

// Book routes for a synthetic library. Ids without bytes get 404.
const localRoutes = (library: MockLibrary) => {
	const ids = new Set(library.books.map((book) => book.id))
	const etag = JSON.stringify(
		createHash('sha256')
			.update(JSON.stringify({ books: library.books }))
			.digest('hex'),
	)
	const listHeaders = { ...catalogHeaders, ETag: etag }
	const fileResponse = (id: string, head: boolean) => {
		const file = library.files.get(id)
		if (!file) return HttpResponse.text('Not found', { status: 404 })
		const headers = {
			'Content-Type': file.contentType,
			'Content-Length': String(file.body.byteLength),
		}
		return new HttpResponse(head ? null : file.body, { headers })
	}
	return [
		http.head(
			'*/api/books',
			() => new HttpResponse(null, { headers: catalogHeaders }),
		),
		http.get('*/api/books', ({ request }) => {
			if (request.headers.get('If-None-Match') === etag)
				return new HttpResponse(null, { status: 304, headers: listHeaders })
			return HttpResponse.json(
				{ books: library.books },
				{ headers: listHeaders },
			)
		}),
		http.get('*/api/books/:id/cover', ({ params }) =>
			pixelResponse(ids.has(String(params.id))),
		),
		http.head('*/api/books/:id', ({ params }) =>
			fileResponse(String(params.id), true),
		),
		http.get('*/api/books/:id', ({ params }) =>
			fileResponse(String(params.id), false),
		),
	]
}

// Answers /api requests from the local library first, then the mock handlers.
// Unmatched requests get 404.
// Routes are built once per library, not per request.
const routeCache = new WeakMap<MockLibrary, ReturnType<typeof localRoutes>>()
const routesFor = (library: MockLibrary) => {
	const cached = routeCache.get(library)
	if (cached) return cached
	const routes = [...localRoutes(library), ...handlers]
	routeCache.set(library, routes)
	return routes
}

export const fixtureApiResponse = async (
	request: Request,
	library?: MockLibrary,
) => {
	const routes = library ? routesFor(library) : [coverHandler, ...handlers]
	const response = await getResponse(routes, request)
	return response ?? HttpResponse.text('Not found', { status: 404 })
}

// Reads the request body into a buffer. Returns null when it exceeds the limit.
const readBody = async (req: IncomingMessage) => {
	const chunks: Buffer[] = []
	let size = 0
	for await (const chunk of req as AsyncIterable<Buffer>) {
		size += chunk.length
		if (size > maxBodyBytes) return null
		chunks.push(chunk)
	}
	return Buffer.concat(chunks)
}

// Rebuilds the request on a fixed origin and forwards only method, JSON type and body.
const toRequest = async (req: IncomingMessage) => {
	const method = req.method ?? 'GET'
	const body = await readBody(req)
	if (body === null) return null
	const headers: Record<string, string> = {}
	if (req.headers['content-type'] === 'application/json')
		headers['Content-Type'] = 'application/json'
	if (typeof req.headers['if-none-match'] === 'string')
		headers['If-None-Match'] = req.headers['if-none-match']
	const hasBody = method !== 'GET' && method !== 'HEAD'
	return new Request(new URL(req.url ?? '/', origin), {
		method,
		headers,
		body: hasBody ? body : undefined,
	})
}

const writeResponse = async (
	res: ServerResponse,
	response: Response,
	method: string,
) => {
	const headers = Object.fromEntries(response.headers)
	res.writeHead(response.status, headers)
	res.end(
		method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()),
	)
}

// Preview middleware: every /api request is answered here and never forwarded.
export const fixtureApiPlugin = (library?: MockLibrary): Plugin => ({
	name: 'perf-fixture',
	enforce: 'pre',
	configurePreviewServer(server) {
		server.middlewares.use((req, res, next) => {
			const url = new URL(req.url ?? '/', origin)
			if (!/^\/api(\/|$)/.test(url.pathname)) return next()
			const method = req.method ?? 'GET'
			toRequest(req)
				.then(async (request) => {
					if (!request)
						return writeResponse(
							res,
							HttpResponse.text('Too large', { status: 413 }),
							method,
						)
					return writeResponse(
						res,
						await fixtureApiResponse(request, library),
						method,
					)
				})
				.catch(() => {
					if (!res.headersSent)
						res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
					res.end('Fixture error')
				})
		})
	},
})
