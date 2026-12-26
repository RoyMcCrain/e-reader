import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import {
	createServer,
	request,
	type IncomingMessage,
	type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

import { afterEach, expect, test } from 'vite-plus/test'

import { compressedAssetsPlugin } from './compression.ts'

let directory: string | undefined
let server: ReturnType<typeof createServer> | undefined

const startServer = async () => {
	directory = await mkdtemp(join(tmpdir(), 'perf-compression-'))
	await mkdir(join(directory, 'assets'))
	const original = Buffer.from(
		'const app = "' + 'performance-test-'.repeat(300) + '";',
	)
	await writeFile(join(directory, 'assets', 'app.js'), original)
	// A file outside assets/ that a traversal path must never reach.
	await writeFile(join(directory, 'secret.js'), 'secret')
	let handler: (
		req: IncomingMessage,
		res: ServerResponse,
		next: () => void,
	) => void
	const plugin = compressedAssetsPlugin(directory)
	const previewServer = {
		middlewares: {
			use: (middleware: unknown) => {
				handler = middleware as typeof handler
			},
		},
	}
	const hook = plugin.configurePreviewServer
	const configure = typeof hook === 'function' ? hook : hook?.handler
	await configure?.call(undefined as never, previewServer as never)
	server = createServer((req, res) =>
		handler(req, res, () => {
			res.statusCode = 404
			res.end()
		}),
	)
	await new Promise<void>((resolve) => server?.listen(0, resolve))
	return { original, port: (server.address() as { port: number }).port }
}

const get = (port: number, path: string, acceptEncoding?: string) =>
	new Promise<{
		headers: import('node:http').IncomingHttpHeaders
		body: Buffer
		status: number
	}>((resolve, reject) => {
		const req = request(
			{
				host: '127.0.0.1',
				port,
				path,
				headers: acceptEncoding ? { 'Accept-Encoding': acceptEncoding } : {},
			},
			(res) => {
				const chunks: Buffer[] = []
				res.on('data', (chunk: Buffer) => chunks.push(chunk))
				res.on('end', () =>
					resolve({
						headers: res.headers,
						body: Buffer.concat(chunks),
						status: res.statusCode ?? 0,
					}),
				)
			},
		)
		req.on('error', reject)
		req.end()
	})

afterEach(async () => {
	if (server)
		await new Promise<void>((resolve, reject) =>
			server?.close((error) => (error ? reject(error) : resolve())),
		)
	if (directory) await rm(directory, { recursive: true, force: true })
	server = undefined
	directory = undefined
})

test('compresses an asset with zstd and returns its original bytes after decompression', async () => {
	const { original, port } = await startServer()
	const response = await get(port, '/assets/app.js', 'gzip, zstd')
	expect(response.status).toBe(200)
	expect(response.headers['content-encoding']).toBe('zstd')
	expect(response.headers['content-type']).toBe(
		'text/javascript; charset=utf-8',
	)
	expect(zstdDecompressSync(response.body)).toEqual(original)
})

test('passes through requests that do not accept zstd', async () => {
	const { port } = await startServer()
	const response = await get(port, '/assets/app.js', 'gzip')
	expect(response.status).toBe(404)
	expect(response.headers['content-encoding']).toBeUndefined()
})

test('passes through traversal paths', async () => {
	const { port } = await startServer()
	for (const path of ['/assets/..%2Fsecret.js', '/assets/%2E%2E/secret.js']) {
		const response = await get(port, path, 'zstd')
		expect(response.status).toBe(404)
		expect(response.headers['content-encoding']).toBeUndefined()
	}
})
