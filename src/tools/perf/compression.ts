import { readFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import type { Plugin } from 'vite'

// A single file name under /assets/, so a request can never leave that folder.
const assetPattern = /^\/assets\/([\w.-]+\.(?:js|css))$/

const acceptsZstd = (req: IncomingMessage) =>
	(req.headers['accept-encoding'] ?? '')
		.split(',')
		.some((encoding) => encoding.trim().split(';')[0] === 'zstd')

// Returns the asset file name this plugin should serve, or undefined to fall through.
const assetNameOf = (req: IncomingMessage) => {
	if (req.method !== 'GET' && req.method !== 'HEAD') return undefined
	if (!acceptsZstd(req)) return undefined
	const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
	// The path stays percent-encoded, so an encoded slash cannot reach another folder.
	return assetPattern.exec(pathname)?.[1]
}

const contentTypeOf = (name: string) =>
	name.endsWith('.js')
		? 'text/javascript; charset=utf-8'
		: 'text/css; charset=utf-8'

// Production (Cloudflare) serves these files with zstd, and Lighthouse's simulated
// network uses the transferred bytes, so the local server must compress them too.
export const compressedAssetsPlugin = (root: string): Plugin => {
	// The build does not change while the server runs, so each file is compressed once.
	const cache = new Map<string, Buffer>()
	const compressed = async (name: string) => {
		const cached = cache.get(name)
		if (cached) return cached
		const file = await readFile(join(root, 'assets', name)).catch(
			() => undefined,
		)
		if (!file) return undefined
		const body = zstdCompressSync(file)
		cache.set(name, body)
		return body
	}
	return {
		name: 'perf-compressed-assets',
		enforce: 'pre',
		configurePreviewServer(server) {
			server.middlewares.use((req, res, next) => {
				const name = assetNameOf(req)
				if (!name) return next()
				void compressed(name)
					.then((body) => {
						if (!body) return next()
						res.writeHead(200, {
							'Content-Type': contentTypeOf(name),
							'Content-Encoding': 'zstd',
							Vary: 'Accept-Encoding',
							'Content-Length': body.byteLength,
						})
						res.end(req.method === 'HEAD' ? undefined : body)
					})
					.catch(next)
			})
		},
	}
}
