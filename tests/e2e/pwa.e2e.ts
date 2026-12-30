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

async function catalogSnapshotRows(page: import('@playwright/test').Page) {
	return page.evaluate(async () => {
		const databases = await indexedDB.databases()
		if (!databases.some((database) => database.name === 'reader-catalog'))
			return 0
		return new Promise<number>((resolve) => {
			const request = indexedDB.open('reader-catalog')
			request.onsuccess = () => {
				const db = request.result
				if (!db.objectStoreNames.contains('catalog')) {
					db.close()
					resolve(0)
					return
				}
				const read = db
					.transaction('catalog')
					.objectStore('catalog')
					.get('books')
				read.onsuccess = () => {
					db.close()
					try {
						const result = read.result as { json?: unknown } | undefined
						const snapshot = JSON.parse(
							typeof result?.json === 'string' ? result.json : '{}',
						) as { books?: unknown }
						resolve(Array.isArray(snapshot.books) ? snapshot.books.length : 0)
					} catch {
						resolve(0)
					}
				}
				read.onerror = () => {
					db.close()
					resolve(0)
				}
			}
			request.onerror = () => resolve(0)
		})
	})
}

test('production PWA metadata and service worker avoid caching API responses, and an update takes over without reloading', async ({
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
	// The update controls the open page at once, without waiting for it to close.
	const updated = `${new URL('/', page.url()).origin}/sw.js?update=probe`
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const registration = await navigator.serviceWorker.getRegistration('/')
				return {
					activeURL: registration?.active?.scriptURL,
					waitingURL: registration?.waiting?.scriptURL,
					controllerURL: navigator.serviceWorker.controller?.scriptURL,
				}
			}),
		)
		.toEqual({
			activeURL: updated,
			waitingURL: undefined,
			controllerURL: updated,
		})
	// The page itself was neither reloaded nor navigated.
	expect(
		await page.evaluate(() => document.documentElement.dataset.pwaSentinel),
	).toBe('preserved')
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
	// A denial from either home page request would clear the session cache mid-test.
	await context.route('**/api/books', (route) =>
		route.fulfill({ json: { books: [] } }),
	)
	await context.route('**/api/read-later', (route) =>
		route.fulfill({ json: { saves: [] } }),
	)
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

test('width-specific cover URLs use the session cover cache', async ({
	page,
	context,
}) => {
	await controlled(page)
	const widthUrl = `${coverUrl}?width=320`
	let hits = 0
	await context.route(/\/api\/books\/b+\/cover\?width=320$/, async (route) => {
		hits += 1
		await fulfillCover(route, Math.floor(Date.now() / 1000) + 3600)
	})
	const readCover = () =>
		page.evaluate(async (url) => (await fetch(url)).status, widthUrl)
	expect(await readCover()).toBe(200)
	expect(await readCover()).toBe(200)
	expect(hits).toBe(1)
	expect(
		await page.evaluate(
			async (url) =>
				(await (await caches.open('shiori-covers-v1')).match(url)) !==
				undefined,
			widthUrl,
		),
	).toBe(true)

	await context.route('**/api/books/*/cover**', (route) =>
		route.abort('internetdisconnected'),
	)
	expect(
		await page.evaluate(
			async (url) => await (await fetch(url)).text(),
			coverUrl,
		),
	).toBe(imageBody)
})

test('the session cover cache keeps at most 1000 covers and drops the oldest', async ({
	page,
	context,
}) => {
	await controlled(page)
	await page.evaluate(async () => {
		const now = Math.floor(Date.now() / 1000) + 3600
		const session = await caches.open('shiori-covers-v1')
		const pinned = await caches.open('shiori-pinned-covers-v1')
		const seeded = Array.from({ length: 1000 }, (_, index) =>
			index.toString(16).padStart(64, '0'),
		)
		for (const id of seeded) {
			await session.put(
				`/api/books/${id}/cover`,
				new Response('x', {
					headers: {
						'Content-Type': 'image/png',
						'X-Session-Expires': String(now),
					},
				}),
			)
		}
		await pinned.put(
			`/api/books/${'f'.repeat(64)}/cover`,
			new Response('pinned', { headers: { 'Content-Type': 'image/png' } }),
		)
	})
	const firstSeeded = `/api/books/${'0'.repeat(64)}/cover`
	const secondSeeded = `/api/books/${'1'.padStart(64, '0')}/cover`
	const newId = 'e'.repeat(64)
	const newUrl = `/api/books/${newId}/cover`
	await context.route(`**${newUrl}`, (route) =>
		fulfillCover(route, Math.floor(Date.now() / 1000) + 3600),
	)
	expect(
		await page.evaluate(async (url) => (await fetch(url)).status, newUrl),
	).toBe(200)
	// Count and membership are read together, so the wait ends only on the trimmed cache.
	await expect
		.poll(() =>
			page.evaluate(
				async (urls) => {
					const cache = await caches.open('shiori-covers-v1')
					return [
						(await cache.keys()).length,
						...(await Promise.all(
							urls.map(async (url) => Boolean(await cache.match(url))),
						)),
					]
				},
				[firstSeeded, secondSeeded, newUrl],
			),
		)
		.toEqual([1000, false, true, true])
	expect(
		await page.evaluate(async () =>
			Boolean(
				await (
					await caches.open('shiori-pinned-covers-v1')
				).match(`/api/books/${'f'.repeat(64)}/cover`),
			),
		),
	).toBe(true)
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
	await context.route('**/api/books/**/cover**', (route) =>
		route.abort('internetdisconnected'),
	)
	expect(
		await page.evaluate(
			async (url) => await (await fetch(url)).text(),
			pinnedUrl,
		),
	).toBe('pinned')
	expect(
		await page.evaluate(
			async (url) => await (await fetch(url)).text(),
			`${pinnedUrl}?width=320`,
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
	await context.unroute('**/api/books/**/cover**')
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

test('the saved book list is shown on an offline launch without caching API data', async ({
	page,
	context,
}) => {
	const books = [
		{ id: 'a'.repeat(64), name: '保存本1.epub', format: 'epub', size: 10 },
		{ id: 'b'.repeat(64), name: '保存本2.zip', format: 'zip', size: 20 },
	]
	const json = (body: unknown) => ({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify(body),
	})
	await context.route('**/api/books', (route) => route.fulfill(json({ books })))
	await context.route('**/api/read-later', (route) =>
		route.fulfill(json({ saves: [] })),
	)
	await context.route('**/api/reading-positions', (route) =>
		route.fulfill(json({ positions: [] })),
	)
	await context.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: '' }),
	)
	// Registered last, so it runs first: one switch takes the whole network away.
	let offline = false
	await context.route('**/*', (route) =>
		offline ? route.abort('internetdisconnected') : route.fallback(),
	)
	await controlled(page)
	await page.reload()
	// The offline shell stores its assets before the document, so the document shows that saving finished.
	await expect
		.poll(() =>
			page.evaluate(async () =>
				(await (await caches.open('shiori-shell-v1')).keys()).some(
					(request) => new URL(request.url).pathname === '/',
				),
			),
		)
		.toBe(true)
	const first = page.getByRole('button', { name: '保存本1.epub、EPUB' })
	const second = page.getByRole('button', { name: '保存本2.zip、ZIP' })
	const openShelf = async () => {
		await page.goto('/')
		await page.getByRole('link', { name: '本棚', exact: true }).click()
	}
	// The network list is on screen before storage has opened and saved it, and nothing on the
	// page signals the save. Each attempt therefore stays online a little longer before leaving.
	let settle = 0
	await expect(async () => {
		offline = false
		await openShelf()
		await expect(first).toBeVisible()
		await page.waitForTimeout(settle)
		settle += 1000
		offline = true
		await openShelf()
		await expect(first).toBeVisible({ timeout: 3000 })
	}).toPass({ timeout: 30_000 })
	await expect(second).toBeVisible()
	await expect(
		page.getByText('最新の一覧を確認できませんでした。'),
	).toBeVisible()
	const assertNoticeGeometry = async () => {
		const geometry = await page.evaluate(() => {
			const noticeElement = [...document.querySelectorAll('output')].find(
				(element) => element.textContent?.includes('保存済みの一覧'),
			)
			const paragraph = noticeElement?.querySelector('p')
			const button = noticeElement?.querySelector('button')
			if (!noticeElement || !paragraph || !button) return null
			const box = (element: Element) => {
				const rect = element.getBoundingClientRect()
				return {
					left: rect.left,
					right: rect.right,
					top: rect.top,
					bottom: rect.bottom,
					height: rect.height,
				}
			}
			return {
				notice: box(noticeElement),
				paragraph: box(paragraph),
				button: box(button),
				scrollWidth: document.documentElement.scrollWidth,
				clientWidth: document.documentElement.clientWidth,
			}
		})
		expect(geometry).not.toBeNull()
		if (!geometry) return
		for (const child of [geometry.paragraph, geometry.button]) {
			expect(child.left).toBeGreaterThanOrEqual(geometry.notice.left - 1)
			expect(child.right).toBeLessThanOrEqual(geometry.notice.right + 1)
			expect(child.top).toBeGreaterThanOrEqual(geometry.notice.top - 1)
			expect(child.bottom).toBeLessThanOrEqual(geometry.notice.bottom + 1)
		}
		expect(geometry.button.height).toBeGreaterThanOrEqual(36)
		expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth)
	}
	await assertNoticeGeometry()
	await page.setViewportSize({ width: 320, height: 800 })
	await assertNoticeGeometry()
	expect(await hasApiCache(page)).toBe(false)
})

test('the book list is saved when storage becomes available without reloading', async ({
	page,
	context,
}) => {
	test.setTimeout(90_000)
	const books = [
		{ id: 'c'.repeat(64), name: '後から保存1.epub', format: 'epub', size: 10 },
		{ id: 'd'.repeat(64), name: '後から保存2.zip', format: 'zip', size: 20 },
	]
	const json = (body: unknown) => ({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify(body),
	})
	await context.route('**/api/books', (route) => route.fulfill(json({ books })))
	await context.route('**/api/read-later', (route) =>
		route.fulfill(json({ saves: [] })),
	)
	await context.route('**/api/reading-positions', (route) =>
		route.fulfill(json({ positions: [] })),
	)
	await context.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: '' }),
	)
	let offline = false
	await context.route('**/*', (route) =>
		offline ? route.abort('internetdisconnected') : route.fallback(),
	)
	// The first open fails before IndexedDB creates the catalog database. The flag
	// is in localStorage so later navigations keep the released state.
	await page.addInitScript(() => {
		const open = indexedDB.open.bind(indexedDB)
		const opened = 'e2e-catalog-storage-opened'
		indexedDB.open = ((name: string, version?: number) => {
			if (name === 'reader-catalog' && !localStorage.getItem(opened))
				throw new Error('catalog storage blocked')
			return open(name, version)
		}) as typeof indexedDB.open
		;(
			window as unknown as { openCatalogStorage: () => void }
		).openCatalogStorage = () => localStorage.setItem(opened, '1')
	})
	const gaveUp = page.waitForEvent('console', {
		predicate: (message) =>
			message.text().includes('Catalog persistence unavailable'),
		timeout: 30_000,
	})
	await controlled(page)
	await gaveUp
	await expect
		.poll(() =>
			page.evaluate(async () =>
				(await (await caches.open('shiori-shell-v1')).keys()).some(
					(request) => new URL(request.url).pathname === '/',
				),
			),
		)
		.toBe(true)

	// The list still comes from the network while storage cannot be opened.
	await page.goto('/bookshelf')
	const first = page.getByRole('button', { name: '後から保存1.epub、EPUB' })
	await expect(first).toBeVisible()
	expect(await catalogSnapshotRows(page)).toBe(0)

	// Storage becomes available while this page stays open; a retry adopts it and saves the shown list.
	await page.evaluate(() => {
		;(
			window as unknown as { openCatalogStorage: () => void }
		).openCatalogStorage()
	})
	await expect
		.poll(() => catalogSnapshotRows(page), { timeout: 45_000 })
		.toBe(books.length)
	await expect(first).toBeVisible()

	// The next launch has no network and restores the list that was saved late.
	await expect(async () => {
		offline = true
		await page.goto('/')
		await page.getByRole('link', { name: '本棚', exact: true }).click()
		await expect(first).toBeVisible({ timeout: 3000 })
	}).toPass({ timeout: 30_000 })
	await expect(
		page.getByRole('button', { name: '後から保存2.zip、ZIP' }),
	).toBeVisible()
	await expect(
		page.getByText('最新の一覧を確認できませんでした。'),
	).toBeVisible()
})

test('settings reports the manual offline shell save outcome', async ({
	page,
	context,
}) => {
	await context.route('**/api/books**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				books: [
					{ id: 'a'.repeat(64), name: 'A.epub', format: 'epub', size: 4 },
					{ id: 'b'.repeat(64), name: 'B.epub', format: 'epub', size: 5 },
				],
			}),
		}),
	)
	await controlled(page)
	await page.goto('/config')
	const button = page.getByRole('button', { name: '状態を確認' })
	await button.click()
	const report = page.getByTestId('offline-report')
	await expect(report).toContainText('保存結果: 成功（manual）')
	await expect(report).toContainText('保存方式: IndexedDB（端末に保存）')
	await expect(report).toContainText('行数: 2件')
	// The save that ran when the worker took over is shown next to the manual one.
	await expect(report).toContainText('前回の自動保存: 成功（activate）')
	await expect(report).toContainText('/ 文書: あり')
	const precache: unknown = await (
		await page.request.get('/precache.json')
	).json()
	const precacheCount = Array.isArray(precache)
		? new Set(
				precache.filter((path): path is string => typeof path === 'string'),
			).size
		: 0
	const saved = await report.locator('pre').textContent()
	const savedCount = Number(saved?.match(/保存数: (\d+)件/)?.[1] ?? 0)
	expect(savedCount).toBeGreaterThanOrEqual(precacheCount)

	// One file the device cannot fetch: the report names it, not just the first failure.
	const blocked = Array.isArray(precache)
		? precache.find(
				(path): path is string =>
					typeof path === 'string' && path.endsWith('.js'),
			)
		: undefined
	expect(blocked).toBeDefined()
	await page.evaluate(
		async (path) => (await caches.open('shiori-shell-v1')).delete(path),
		blocked!,
	)
	await context.route(`**${blocked!}`, (route) => route.abort('failed'))
	await button.click()
	await expect(report).toContainText('保存結果: 失敗（manual）')
	await expect(report).toContainText(`エラー: ${blocked!}: fetch failed`)
	await expect(report).toContainText('取得できないファイル: 1件')

	await context.route('**/precache.json', (route) =>
		route.fulfill({ status: 500, body: '' }),
	)
	await button.click()
	await expect(report).toContainText('エラー: precache.json: HTTP 500')
})

test('offline launch serves the cached app shell without caching API data', async ({
	page,
	context,
}) => {
	// One visit is enough: the shell is saved when the worker takes over.
	await controlled(page)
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
	await expect(page.locator('h1')).toHaveText('ホーム')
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

test('the stored shelf view and footer state apply to the server-rendered shelf', async ({
	page,
}) => {
	const books = [
		{
			id: 'a'.repeat(64),
			name: '漫画.epub',
			format: 'epub',
			size: 10,
			genre: 'manga',
		},
		{ id: 'b'.repeat(64), name: '小説.epub', format: 'epub', size: 10 },
	]
	const json = (body: unknown) => ({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify(body),
	})
	await page.route('**/api/books', (route) => route.fulfill(json({ books })))
	await page.route('**/api/read-later', (route) =>
		route.fulfill(json({ saves: [] })),
	)
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill(json({ positions: [] })),
	)
	await page.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: '' }),
	)
	await page.addInitScript(() => {
		localStorage.setItem(
			'shiori.bookshelf.view.v1',
			JSON.stringify({ sort: 'newest', genre: 'manga' }),
		)
		localStorage.setItem('shiori.bookshelf.footer-collapsed.v1', '1')
	})
	await page.setViewportSize({ width: 390, height: 700 })
	const pageErrors: string[] = []
	page.on('pageerror', (error) => pageErrors.push(error.message))

	await page.goto('/bookshelf')

	// The server renders the defaults; the stored values must replace them.
	const show = page.getByRole('button', { name: '表示設定を開く' })
	await expect(show).toBeInViewport({ ratio: 1 })
	await expect(
		page.getByRole('contentinfo', { name: '本棚の絞り込みと表示設定' }),
	).toBeHidden()
	await show.click()
	await expect(page.getByLabel('表示順')).toHaveValue('newest')
	await expect(page.getByLabel('ジャンル', { exact: true })).toHaveValue(
		'manga',
	)
	await expect(page.getByText('条件に合う本 1 冊')).toBeVisible()
	// A first render that differs from the server HTML makes React throw.
	expect(pageErrors).toEqual([])
})
