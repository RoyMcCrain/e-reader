/// <reference lib="webworker" />

const worker = /** @type {ServiceWorkerGlobalScope & typeof globalThis} */ (
	globalThis
)
const coversCache = 'shiori-covers-v1'
const pinnedCache = 'shiori-pinned-covers-v1'
const shellCache = 'shiori-shell-v1'
const coverPattern = /^\/api\/books\/[a-f0-9]{64}\/cover$/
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
async function pinnedResponse(request) {
	return (await (await caches.open(pinnedCache)).match(request)) ?? null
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
	if (await pinned.match(request)) await pinned.put(request, copy.clone())
	if (expires !== null && expires <= now + 86400) {
		await session.put(request, copy)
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
		return (await pinnedResponse(request)) ?? Response.error()
	}
	if (isDenied(response)) return handleCoverDenial(request, response)
	// A failed write (quota, eviction) must not break the image itself.
	if (isUsableCover(response))
		await storeUsableCover(request, response.clone(), session).catch(() => {})
	return response
}

/** @param {Cache} cache */
async function removeExpiredCovers(cache) {
	for (const request of await cache.keys()) {
		const response = await cache.match(request)
		const expires = response && coverExpiry(response)
		if (expires === null || expires === undefined) await cache.delete(request)
	}
}

/** @param {string[]} paths @param {Cache} shell */
async function cacheMissingAssets(paths, shell) {
	const missing = []
	for (const path of paths) {
		if (await shell.match(path)) continue
		const asset = await fetch(path)
		if (!asset.ok || asset.type !== 'basic')
			throw new Error('Shell asset request failed')
		missing.push([path, asset])
	}
	for (const [path, asset] of missing) await shell.put(path, asset)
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

/** @param {Response} response */
async function storeShell(response) {
	const shell = await caches.open(shellCache)
	const manifestResponse = await fetch('/precache.json', { cache: 'no-store' })
	if (!manifestResponse.ok) throw new Error('Precache manifest request failed')
	const paths = /** @type {string[]} */ (await manifestResponse.json())
	const listed = [...new Set([...paths, ...staticAssets])]
	await cacheMissingAssets(listed, shell)
	// A route loader that renders private data would make this document private.
	await shell.put('/', response)
	return { shell, listed }
}

/** @param {Response} response */
async function refreshShell(response) {
	const { shell, listed } = await storeShell(response)
	await removeUnlistedShell(shell, listed)
}

// Saves the shell as soon as this version takes over, so the next launch works offline
// without first reopening the top page. Pages still running the previous build keep its
// cached files; they are removed on the next online visit to the top page.
async function warmShell() {
	const response = await fetch('/', {
		credentials: 'same-origin',
		cache: 'no-store',
	})
	if (isShellDocument(response)) await storeShell(response)
	else await response.body?.cancel()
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
	await removeExpiredCovers(await caches.open(coversCache))
}

/** @param {Response} response @param {Response | undefined} documentCopy */
async function afterNavigation(response, documentCopy) {
	// isDenied also covers the opaque redirect to the Access login.
	if (isDenied(response)) await caches.delete(coversCache)
	else await sweepExpiredCovers()
	// A failed refresh keeps the previous shell.
	if (documentCopy) await refreshShell(documentCopy)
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
			.then(() => warmShell().catch(() => {})),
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
	if (url.search === '' && coverPattern.test(url.pathname)) {
		event.respondWith(handleCover(event))
		return
	}
	if (url.pathname.startsWith('/assets/')) event.respondWith(handleAsset(event))
})
