import { expect, test } from '@playwright/test'

async function controlled(page: import('@playwright/test').Page) {
	await page.goto('/')
	await expect
		.poll(() =>
			page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
		)
		.toBe(true)
}

async function hasApiCache(page: import('@playwright/test').Page) {
	return page.evaluate(async () => {
		const cachesList = await Promise.all(
			(await caches.keys()).map(async (name) =>
				(await caches.open(name)).keys(),
			),
		)
		return cachesList
			.flat()
			.some((request) => new URL(request.url).pathname.startsWith('/api/'))
	})
}

test('production PWA metadata and service worker avoid caching API responses or reloading', async ({
	page,
}) => {
	const navigations: string[] = []
	page.on('request', (request) => {
		if (request.isNavigationRequest() && request.frame() === page.mainFrame())
			navigations.push(request.url())
	})
	await controlled(page)
	const manifestLink = page.locator('link[rel="manifest"]')
	await expect(manifestLink).toHaveAttribute('crossorigin', 'use-credentials')
	expect(await manifestLink.getAttribute('href')).toBe('/manifest.webmanifest')
	const manifestResponse = await page.request.get('/manifest.webmanifest')
	expect(manifestResponse.status()).toBe(200)
	expect(manifestResponse.headers()['content-type']).toContain(
		'application/manifest+json',
	)
	expect(await manifestResponse.json()).toMatchObject({
		id: '/',
		start_url: '/',
		scope: '/',
		name: '栞 — ブラウザー読書室',
		short_name: '栞',
		lang: 'ja',
		display: 'standalone',
		theme_color: '#586d57',
		background_color: '#f4f0e7',
		icons: [
			{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
			{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
		],
	})
	const devtools = await page.context().newCDPSession(page)
	expect(await devtools.send('Page.getAppManifest')).toMatchObject({
		url: `${new URL('/', page.url()).origin}/manifest.webmanifest`,
		errors: [],
	})
	for (const [path, dimension] of [
		['/icons/icon-192.png', 192],
		['/icons/icon-512.png', 512],
		['/icons/apple-touch-icon.png', 180],
	] as const) {
		expect(
			await page.evaluate(async (url) => {
				const image = new Image()
				image.src = url
				await image.decode()
				return [image.naturalWidth, image.naturalHeight]
			}, path),
		).toEqual([dimension, dimension])
	}
	const workerState = await page.evaluate(async () => {
		const registration = await navigator.serviceWorker.getRegistration('/')
		return {
			scriptURL: registration?.active?.scriptURL,
			controllerURL: navigator.serviceWorker.controller?.scriptURL,
			updateViaCache: registration?.updateViaCache,
		}
	})
	expect(workerState).toEqual({
		scriptURL: `${new URL('/', page.url()).origin}/sw.js`,
		controllerURL: `${new URL('/', page.url()).origin}/sw.js`,
		updateViaCache: 'none',
	})
	await page.context().route('**/api/books**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: [] }),
		}),
	)
	await page.context().route('**/api/reading-positions/**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ position: null }),
		}),
	)
	const results = await page.evaluate(async () => {
		const books = await fetch('/api/books')
		const position = await fetch(`/api/reading-positions/${'a'.repeat(64)}`)
		return [
			books.status,
			await books.json(),
			position.status,
			await position.json(),
		]
	})
	expect(results).toEqual([200, { books: [] }, 200, { position: null }])
	expect(await hasApiCache(page)).toBe(false)
	await page.evaluate(async () => {
		document.documentElement.dataset.pwaSentinel = 'preserved'
		await navigator.serviceWorker.register('/sw.js?update=probe', {
			scope: '/',
			updateViaCache: 'none',
		})
	})
	await expect
		.poll(() =>
			page.evaluate(
				async () =>
					(await navigator.serviceWorker.getRegistration('/'))?.waiting
						?.scriptURL,
			),
		)
		.toBe(`${new URL('/', page.url()).origin}/sw.js?update=probe`)
	expect(
		await page.evaluate(async () => {
			const registration = await navigator.serviceWorker.getRegistration('/')
			return {
				activeURL: registration?.active?.scriptURL,
				controllerURL: navigator.serviceWorker.controller?.scriptURL,
				sentinel: document.documentElement.dataset.pwaSentinel,
			}
		}),
	).toEqual({
		activeURL: `${new URL('/', page.url()).origin}/sw.js`,
		controllerURL: `${new URL('/', page.url()).origin}/sw.js`,
		sentinel: 'preserved',
	})
	expect(navigations).toHaveLength(1)
})

const coverId = 'b'.repeat(64)
const coverUrl = `/api/books/${coverId}/cover`
const imageBody = 'cover'

async function fulfillCover(
	route: import('@playwright/test').Route,
	expiry: number,
	status = 200,
) {
	await route.fulfill({
		status,
		contentType: 'image/png',
		headers: { 'X-Session-Expires': String(expiry) },
		body: imageBody,
	})
}

test('session cover cache expires entries and clears on denial', async ({
	page,
	context,
}) => {
	await controlled(page)
	let hits = 0
	await context.route(`**${coverUrl}`, async (route) => {
		hits += 1
		await fulfillCover(route, Math.floor(Date.now() / 1000) + 3600)
	})
	const readCover = () =>
		page.evaluate(async (url) => (await fetch(url)).status, coverUrl)
	expect(await readCover()).toBe(200)
	expect(await readCover()).toBe(200)
	expect(hits).toBe(1)
	const expired = `/api/books/${'c'.repeat(64)}/cover`
	await context.route(`**${expired}`, async (route) =>
		fulfillCover(route, Math.floor(Date.now() / 1000) - 1),
	)
	// An expiry beyond the 24h session limit is not trusted either.
	const tooLong = `/api/books/${'7'.repeat(64)}/cover`
	await context.route(`**${tooLong}`, async (route) =>
		fulfillCover(route, Math.floor(Date.now() / 1000) + 86_400 + 600),
	)
	for (const url of [expired, tooLong]) {
		expect(
			await page.evaluate(async (path) => (await fetch(path)).status, url),
		).toBe(200)
		expect(
			await page.evaluate(
				async (path) =>
					(await (await caches.open('shiori-covers-v1')).match(path)) ===
					undefined,
				url,
			),
			url,
		).toBe(true)
	}
	await page.evaluate(async (url) => {
		const cache = await caches.open('shiori-covers-v1')
		await cache.put(
			url,
			new Response('old', {
				headers: { 'Content-Type': 'image/png', 'X-Session-Expires': '1' },
			}),
		)
	}, coverUrl)
	await context.unroute(`**${coverUrl}`)
	await context.route(`**${coverUrl}`, async (route) => {
		hits += 1
		await fulfillCover(route, Math.floor(Date.now() / 1000) + 3600)
	})
	expect(await readCover()).toBe(200)
	expect(hits).toBe(2)
	await page.evaluate(async (url) => {
		await (
			await caches.open('shiori-covers-v1')
		).put(
			url,
			new Response('expired', {
				headers: { 'Content-Type': 'image/png', 'X-Session-Expires': '1' },
			}),
		)
	}, coverUrl)
	await context.unroute(`**${coverUrl}`)
	await context.route(`**${coverUrl}`, async (route) => {
		await fulfillCover(route, Math.floor(Date.now() / 1000) + 3600, 403)
	})
	await readCover()
	expect(
		await page.evaluate(async () =>
			(await caches.keys()).includes('shiori-covers-v1'),
		),
	).toBe(false)
})

test('pinned covers work offline and survive Access denial', async ({
	page,
	context,
}) => {
	await controlled(page)
	const pinnedId = 'd'.repeat(64)
	const pinnedUrl = `/api/books/${pinnedId}/cover`
	await page.evaluate(
		async (url) =>
			(await caches.open('shiori-pinned-covers-v1')).put(
				url,
				new Response('pinned', { headers: { 'Content-Type': 'image/png' } }),
			),
		pinnedUrl,
	)
	await context.route('**/api/books/**/cover', (route) =>
		route.abort('internetdisconnected'),
	)
	expect(
		await page.evaluate(
			async (url) => await (await fetch(url)).text(),
			pinnedUrl,
		),
	).toBe('pinned')
	const missing = `/api/books/${'e'.repeat(64)}/cover`
	expect(
		await page.evaluate(async (url) => {
			try {
				await fetch(url)
				return false
			} catch {
				return true
			}
		}, missing),
	).toBe(true)
	await context.unroute('**/api/books/**/cover')
	await context.route(`**${pinnedUrl}`, (route) =>
		route.fulfill({ status: 403, body: 'denied' }),
	)
	expect(
		await page.evaluate(
			async (url) => await (await fetch(url)).text(),
			pinnedUrl,
		),
	).toBe('pinned')
	const regular = `/api/books/${'f'.repeat(64)}/cover`
	await context.unroute(`**${pinnedUrl}`)
	await context.route(`**${regular}`, (route) =>
		fulfillCover(route, Math.floor(Date.now() / 1000) + 3600),
	)
	await page.evaluate(async (url) => fetch(url), regular)
	expect(
		await page.evaluate(
			async (url) =>
				(await (await caches.open('shiori-pinned-covers-v1')).keys()).some(
					(request) => request.url.endsWith(url),
				),
			regular,
		),
	).toBe(false)
})

test('offline launch serves the cached app shell without caching API data', async ({
	page,
	context,
}) => {
	await controlled(page)
	await page.reload()
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const cache = await caches.open('shiori-shell-v1')
				return (
					(await cache.keys()).some((request) => request.url.endsWith('/')) &&
					(await cache.keys()).some((request) =>
						new URL(request.url).pathname.startsWith('/assets/'),
					)
				)
			}),
		)
		.toBe(true)
	const expiredCover = `/api/books/${'9'.repeat(64)}/cover`
	await page.evaluate(async (url) => {
		await (
			await caches.open('shiori-covers-v1')
		).put(
			url,
			new Response('expired', {
				headers: { 'X-Session-Expires': '1' },
			}),
		)
	}, expiredCover)
	// A read-later save as the app stores it: the file and its book information.
	await page.evaluate(async (bookId) => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const open = indexedDB.open('reader-offline-books', 1)
			open.onupgradeneeded = () =>
				open.result.createObjectStore('books', { keyPath: 'bookId' })
			open.onsuccess = () => resolve(open.result)
			open.onerror = () => reject(open.error ?? new Error('open'))
		})
		await new Promise<void>((resolve, reject) => {
			const write = db.transaction('books', 'readwrite')
			write.objectStore('books').put({
				bookId,
				name: '端末の本.epub',
				format: 'epub',
				size: 1,
				blob: new Blob(['x']),
				savedAt: 1,
				series: '端末のシリーズ',
			})
			write.oncomplete = () => resolve()
			write.onerror = () => reject(write.error ?? new Error('write'))
		})
		db.close()
	}, '8'.repeat(64))
	await context.route('**/*', (route) => route.abort('internetdisconnected'))
	await page.reload()
	await expect(page.locator('h1')).toContainText('ページをひらいて、')
	await expect(
		page.getByRole('button', { name: '端末の本.epub、EPUB' }),
	).toBeVisible()
	expect(await hasApiCache(page)).toBe(false)
	expect(
		await page.evaluate(
			async (url) =>
				(await (await caches.open('shiori-covers-v1')).match(url)) ===
				undefined,
			expiredCover,
		),
	).toBe(true)
})
