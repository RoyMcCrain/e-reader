/// <reference lib="webworker" />

const worker = /** @type {ServiceWorkerGlobalScope & typeof globalThis} */ (
	globalThis
)
const coversCache = 'shiori-covers-v1'
const pinnedCache = 'shiori-pinned-covers-v1'
const shellCache = 'shiori-shell-v1'
const diagnosticsCache = 'shiori-diagnostics-v1'
// Bump this when the service worker changes.
const diagnosticsVersion = '2026-12-29.1'
// Bound device storage. Thumbnails are usually tens of KB, though fallbacks can be larger.
const coverLimit = 1000
const diagnosticsKey = '/__diagnostics/shell'
const coverPattern = /^\/api\/books\/[a-f0-9]{64}\/cover$/
const coverWidthQueryPattern = /^\?width=(240|320|400)$/
const staticAssets = [
	'/manifest.webmanifest',
	'/icon.svg',
	'/icons/icon-192.png',
	'/icons/icon-512.png',
	'/icons/apple-touch-icon.png',
]

/** @param {Response} response */
function coverExpiry(response) {
	const value = Number(response.headers.get('X-Session-Expires'))
	const now = Math.floor(Date.now() / 1000)
	return Number.isSafeInteger(value) && value > now ? value : null
}

/** @param {Response} response */
function isUsableCover(response) {
	return (
		response.ok &&
		response.type === 'basic' &&
		!response.redirected &&
		(response.headers.get('Content-Type') ?? '')
			.toLowerCase()
			.startsWith('image/')
	)
}

/** @param {Response} response */
function isDenied(response) {
	return (
		response.status === 401 ||
		response.status === 403 ||
		response.redirected ||
		response.type !== 'basic'
	)
}

/** @param {Request} request */
function pinnedCoverKey(request) {
	const url = new URL(request.url)
	url.search = ''
	return url.href
}

/** @param {Request} request */
function coverVariantKeys(request) {
	const url = new URL(request.url)
	const keys = []
	for (const search of [
		url.search,
		'',
		'?width=400',
		'?width=320',
		'?width=240',
	]) {
		url.search = search
		if (!keys.includes(url.href)) keys.push(url.href)
	}
	return keys
}

/** @param {Request} request @param {Cache} session */
async function sessionCoverFallback(request, session) {
	for (const key of coverVariantKeys(request)) {
		const cached = await session.match(key)
		if (!cached) continue
		if (coverExpiry(cached) !== null) return cached
		await session.delete(key)
	}
	return null
}

/** @param {Request} request */
async function pinnedResponse(request) {
	const pinned = await caches.open(pinnedCache)
	return (
		(await pinned.match(request)) ??
		(await pinned.match(pinnedCoverKey(request))) ??
		null
	)
}

/** @param {Request} request @param {Response} response */
async function handleCoverDenial(request, response) {
	await caches.delete(coversCache)
	return (await pinnedResponse(request)) ?? response
}

/** @param {Request} request @param {Response} copy @param {Cache} session */
async function storeUsableCover(request, copy, session) {
	const expires = coverExpiry(copy)
	const now = Math.floor(Date.now() / 1000)
	const pinned = await caches.open(pinnedCache)
	// Only refreshes a cover the page pinned; never pins a new one.
	const pinnedKey = pinnedCoverKey(request)
	if (await pinned.match(pinnedKey)) await pinned.put(pinnedKey, copy.clone())
	if (expires !== null && expires <= now + 86400) {
		await session.put(request, copy)
	}
}

/** @param {Cache} cache */
async function trimCovers(cache) {
	const keys = await cache.keys()
	for (const request of keys.slice(0, Math.max(0, keys.length - coverLimit))) {
		await cache.delete(request)
	}
}

/** @param {FetchEvent} event */
async function handleCover(event) {
	const { request } = event
	const session = await caches.open(coversCache)
	const cached = await session.match(request)
	if (cached) {
		const expires = coverExpiry(cached)
		if (expires !== null) return cached
		await session.delete(request)
	}
	let response
	try {
		response = await fetch(request)
	} catch {
		return (
			(await pinnedResponse(request)) ??
			(await sessionCoverFallback(request, session)) ??
			Response.error()
		)
	}
	if (isDenied(response)) return handleCoverDenial(request, response)
	// A failed write (quota, eviction) must not break the image itself.
	if (isUsableCover(response)) {
		await storeUsableCover(request, response.clone(), session).catch(() => {})
		event.waitUntil(trimCoversOnce(session).catch(() => {}))
	}
	return response
}

/** @type {Promise<void> | undefined} */
let trimming

// A shelf finishes many covers together; one pass over the cache serves them all.
// A cover stored during the pass is counted by the next one.
/** @param {Cache} cache */
function trimCoversOnce(cache) {
	trimming ??= trimCovers(cache).finally(() => {
		trimming = undefined
	})
	return trimming
}

/** @param {Cache} cache */
async function removeExpiredCovers(cache) {
	for (const request of await cache.keys()) {
		const response = await cache.match(request)
		const expires = response && coverExpiry(response)
		if (expires === null || expires === undefined) await cache.delete(request)
	}
}

/** @param {string} step @param {() => Promise<Response>} action */
async function requestForStep(step, action) {
	try {
		return await action()
	} catch (error) {
		throw new Error(`${step}: ${errorMessage(error)}`)
	}
}

/** @param {unknown} error */
function errorMessage(error) {
	return error instanceof Error ? error.message : 'unknown error'
}

/** @param {string[]} paths @param {Cache} shell */
async function fetchMissingAssets(paths, shell) {
	const missing = /** @type {[string, Response][]} */ ([])
	for (const path of paths) {
		if (await shell.match(path)) continue
		let asset
		try {
			asset = await fetch(path)
		} catch (error) {
			throw new Error(`${path}: fetch failed (${errorMessage(error)})`)
		}
		if (!asset.ok || asset.type !== 'basic')
			throw new Error(`${path}: HTTP ${asset.status}, type ${asset.type}`)
		missing.push([path, asset])
	}
	return missing
}

/** @param {[string, Response][]} assets @param {Cache} shell */
async function storeMissingAssets(assets, shell) {
	for (const [path, asset] of assets) {
		try {
			await shell.put(path, asset)
		} catch (error) {
			throw new Error(`${path}: cache.put failed (${errorMessage(error)})`)
		}
	}
}

/** @param {string[]} paths @param {Cache} shell */
async function cacheMissingAssets(paths, shell) {
	await storeMissingAssets(await fetchMissingAssets(paths, shell), shell)
}

/** @param {Cache} shell @param {string[]} listed */
async function removeUnlistedShell(shell, listed) {
	const keep = new Set(
		['/', ...listed].map((path) => new URL(path, location.origin).href),
	)
	for (const request of await shell.keys()) {
		if (!keep.has(request.url)) await shell.delete(request)
	}
}

// Every file the shell needs: the build's assets plus the static icons and manifest.
async function listedShellPaths() {
	const manifestResponse = await requestForStep('precache.json', () =>
		fetch('/precache.json', { cache: 'no-store' }),
	)
	if (!manifestResponse.ok)
		throw new Error(`precache.json: HTTP ${manifestResponse.status}`)
	let paths
	try {
		paths = /** @type {string[]} */ (await manifestResponse.json())
	} catch (error) {
		throw new Error(`precache.json: invalid JSON (${errorMessage(error)})`)
	}
	if (!Array.isArray(paths)) throw new Error('precache.json: invalid JSON')
	return [...new Set([...paths, ...staticAssets])]
}

/** @param {Response} response @param {(count: number) => void} setListed */
async function storeShell(response, setListed) {
	const shell = await caches.open(shellCache)
	const listed = await listedShellPaths()
	setListed(listed.length)
	await cacheMissingAssets(listed, shell)
	// A route loader that renders private data would make this document private.
	try {
		await shell.put('/', response)
	} catch (error) {
		throw new Error(`document: cache.put failed (${errorMessage(error)})`)
	}
	return { shell, listed }
}

/** @param {string} path */
async function probePath(path) {
	try {
		const response = await fetch(path)
		await response.body?.cancel()
		return response.ok && response.type === 'basic'
			? ''
			: `HTTP ${response.status}, type ${response.type}`
	} catch (error) {
		return errorMessage(error)
	}
}

// Manual diagnosis only: the save stops at the first file it cannot fetch, so this
// names every such file on this device.
async function probeShell() {
	let paths
	try {
		paths = await listedShellPaths()
	} catch (error) {
		return [errorMessage(error)]
	}
	const failures = []
	for (const path of paths) {
		const reason = await probePath(path)
		if (reason) failures.push(`${path}: ${reason}`)
	}
	return failures.slice(0, 20)
}

/** @param {Response} response @param {(count: number) => void} setListed */
async function refreshShell(response, setListed) {
	const { shell, listed } = await storeShell(response, setListed)
	await removeUnlistedShell(shell, listed)
}

/** @param {'activate' | 'manual' | 'navigation'} trigger @param {number} listed @param {boolean} ok @param {string} error @param {string[]} [failures] */
async function recordShellAttempt(trigger, listed, ok, error, failures = []) {
	try {
		const entries = await (await caches.open(shellCache)).keys()
		const record = {
			version: diagnosticsVersion,
			at: Date.now(),
			trigger,
			ok,
			error,
			listed,
			saved: entries.length,
			failures,
		}
		await (
			await caches.open(diagnosticsCache)
		).put(
			diagnosticsKey,
			new Response(JSON.stringify(record), {
				headers: { 'Content-Type': 'application/json' },
			}),
		)
		return record
	} catch {
		return null
	}
}

// The top page as the shell stores it; anything else (Access login, error page) is refused.
async function fetchShellDocument() {
	const response = await requestForStep('document request', () =>
		fetch('/', { credentials: 'same-origin', cache: 'no-store' }),
	)
	if (isShellDocument(response)) return response
	const type = response.headers.get('Content-Type') ?? ''
	await response.body?.cancel()
	throw new Error(
		`document: HTTP ${response.status}, type ${response.type}, redirected ${response.redirected}, content-type ${type}`,
	)
}

/** @param {'activate' | 'manual'} trigger */
async function warmShell(trigger) {
	let listed = 0
	let error = ''
	try {
		await storeShell(await fetchShellDocument(), (count) => (listed = count))
	} catch (cause) {
		error = errorMessage(cause) || 'unknown error'
	}
	const ok = error === ''
	const failures = trigger === 'manual' && !ok ? await probeShell() : []
	const record = await recordShellAttempt(trigger, listed, ok, error, failures)
	// Recording itself failed (storage refused the write): still answer the page.
	return (
		record ?? {
			version: diagnosticsVersion,
			at: Date.now(),
			trigger,
			ok,
			error,
			listed,
			saved: 0,
			failures,
		}
	)
}

/** @param {Response} response */
function isShellDocument(response) {
	return (
		response.ok &&
		response.type === 'basic' &&
		!response.redirected &&
		(response.headers.get('Content-Type') ?? '')
			.toLowerCase()
			.startsWith('text/html')
	)
}

/** @param {Request} request @param {Response} response */
function shouldRefreshShell(request, response) {
	const url = new URL(request.url)
	return url.pathname === '/' && url.search === '' && isShellDocument(response)
}

// Runs on every navigation so expired covers are removed even when never requested again.
async function sweepExpiredCovers() {
	const cache = await caches.open(coversCache)
	await removeExpiredCovers(cache)
	await trimCovers(cache)
}

/** @param {Response} response @param {Response | undefined} documentCopy */
async function afterNavigation(response, documentCopy) {
	// isDenied also covers the opaque redirect to the Access login.
	if (isDenied(response)) await caches.delete(coversCache)
	else await sweepExpiredCovers()
	// A failed refresh keeps the previous shell.
	if (documentCopy) {
		let listed = 0
		let ok = false
		let error = ''
		try {
			await refreshShell(documentCopy, (count) => (listed = count))
			ok = true
		} catch (cause) {
			error = errorMessage(cause)
		}
		await recordShellAttempt('navigation', listed, ok, error)
	}
}

/** @param {Request} request */
async function offlineDocument(request) {
	const document = await (await caches.open(shellCache)).match('/')
	if (!document) return Response.error()
	return new URL(request.url).pathname === '/'
		? document
		: Response.redirect('/')
}

/** @param {FetchEvent} event */
async function handleNavigation(event) {
	const { request } = event
	let response
	try {
		response = await fetch(request)
	} catch {
		event.waitUntil(sweepExpiredCovers().catch(() => {}))
		return offlineDocument(request)
	}
	const documentCopy = shouldRefreshShell(request, response)
		? response.clone()
		: undefined
	event.waitUntil(afterNavigation(response, documentCopy).catch(() => {}))
	return response
}

/** @param {FetchEvent} event */
async function handleAsset(event) {
	const cache = await caches.open(shellCache)
	// Names are content-hashed, so a Vary header (the asset server sends Vary: Origin) must not cause a miss.
	const cached = await cache.match(event.request, { ignoreVary: true })
	if (cached) return cached
	const response = await fetch(event.request)
	if (response.ok && response.type === 'basic')
		event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}))
	return response
}

// A new version takes over at once instead of waiting for every tab and the installed
// app to close, which rarely happens on a phone. Open pages are not reloaded.
worker.addEventListener('install', (event) => {
	event.waitUntil(worker.skipWaiting())
})

worker.addEventListener('activate', (event) => {
	event.waitUntil(
		worker.clients
			.claim()
			// Offline, or signed out of Access: the next online visit saves the shell.
			.then(() => warmShell('activate')),
	)
})

worker.addEventListener('message', (event) => {
	const data = /** @type {{ type?: unknown } | null } */ (event.data)
	if (data?.type !== 'diagnose-shell' || !event.source) return
	const source = event.source
	if (!('type' in source) || source.type !== 'window') return
	event.waitUntil(
		warmShell('manual').then((record) => {
			event.ports[0]?.postMessage(record)
		}),
	)
})

worker.addEventListener('fetch', (event) => {
	const { request } = event
	const url = new URL(request.url)
	if (url.origin !== worker.location.origin || request.method !== 'GET') return
	if (request.mode === 'navigate') {
		event.respondWith(handleNavigation(event))
		return
	}
	if (
		(url.search === '' || coverWidthQueryPattern.test(url.search)) &&
		coverPattern.test(url.pathname)
	) {
		event.respondWith(handleCover(event))
		return
	}
	if (url.pathname.startsWith('/assets/')) event.respondWith(handleAsset(event))
})
