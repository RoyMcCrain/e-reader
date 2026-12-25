import type { IncomingMessage, ServerResponse } from 'node:http'

import { getResponse, http, HttpResponse } from 'msw'
import type { Plugin } from 'vite'

import { loadMockLibrary } from '../../mocks/data.ts'
import { handlers } from '../../mocks/handlers.ts'

const maxBodyBytes = 64 * 1024
const origin = 'http://127.0.0.1'

// 1x1 PNG, the same pixel used by the mock library.
const pixelBase64 =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII='
const pixel = Uint8Array.from(atob(pixelBase64), (char) => char.charCodeAt(0))

// Covers come from the pixel, so the benchmark never requests missing covers.
const coverHandler = http.get('*/api/books/:id/cover', async ({ params }) => {
	const library = await loadMockLibrary()
	if (!library.books.some((book) => book.id === String(params.id)))
		return HttpResponse.text('Not found', { status: 404 })
	return new HttpResponse(pixel, { headers: { 'Content-Type': 'image/png' } })
})

// Answers /api requests from the mock handlers only. Unmatched requests get 404.
export const fixtureApiResponse = async (request: Request) => {
	const response = await getResponse([coverHandler, ...handlers], request)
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
export const fixtureApiPlugin = (): Plugin => ({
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
					return writeResponse(res, await fixtureApiResponse(request), method)
				})
				.catch(() => {
					if (!res.headersSent)
						res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
					res.end('Fixture error')
				})
		})
	},
})
