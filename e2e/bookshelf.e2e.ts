import { createHash } from 'node:crypto'

import { expect, test } from '@mizchi/mutator-playwright'
import type { Locator, Page, Route } from '@playwright/test'
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'

import { revealReader, turnPage } from './reader-actions'

const coverWebp = Buffer.from(
	'UklGRiwAAABXRUJQVlA4ICAAAABQAQCdASoCAAMAAgA0JQBOgC6gAP7w6MQh1VpbmxIAAA==',
	'base64',
)

const books = [
	{
		id: 'a'.repeat(64),
		name: '巻10.epub',
		format: 'epub',
		size: 10,
		series: '星の旅',
		uploadedAt: '2024-01-01T00:00:00Z',
		hasCover: true,
	},
	{
		id: 'b'.repeat(64),
		name: '巻2.epub',
		format: 'epub',
		size: 10,
		series: '星の旅',
		uploadedAt: '2024-02-01T00:00:00Z',
	},
	{
		id: 'c'.repeat(64),
		name: '別作品.zip',
		format: 'zip',
		size: 10,
		series: '月の森',
		uploadedAt: '2024-03-01T00:00:00Z',
		hasCover: true,
	},
	{ id: 'd'.repeat(64), name: '未分類.epub', format: 'epub', size: 10 },
]

const makeZip = async (pages = 1) => {
	const pixel = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII=',
		'base64',
	)
	const writer = new ZipWriter(new BlobWriter())
	for (let index = 1; index <= pages; index += 1)
		await writer.add(`page${index}.png`, new Uint8ArrayReader(pixel))
	return Buffer.from(await (await writer.close()).arrayBuffer())
}

// Distance from the scroller's top edge to the element, in CSS pixels.
const topInMain = (locator: Locator) =>
	locator.evaluate((element) => {
		const main = element.closest('main')!
		return Math.round(
			element.getBoundingClientRect().top - main.getBoundingClientRect().top,
		)
	})

const isSeriesReturn = (url: URL, name: string) =>
	url.pathname === '/bookshelf' &&
	url.searchParams.get('from') === 'series' &&
	url.searchParams.get('name') === name

const shelfLink = (page: Page, name: string) =>
	page
		.getByRole('region', { name: 'すべての本' })
		.getByRole('link', { name, exact: true })
const activeSeriesShelf = (page: Page) =>
	page.evaluate(
		() =>
			(
				document.activeElement?.closest(
					'[data-series-shelf]',
				) as HTMLElement | null
			)?.dataset.seriesShelf,
	)
const revealSeriesShelf = async (page: Page, name: string) => {
	const link = shelfLink(page, name)
	await page.evaluate(() => {
		document.querySelector('main')?.scrollTo({ top: 0, behavior: 'instant' })
	})
	// A jump back to the top is a fast fling; let rendering resume before stepping down.
	await page.waitForTimeout(150)
	for (let step = 0; step < 40; step += 1) {
		if (await link.isVisible()) {
			const box = await link.boundingBox()
			const clientHeight = await page.evaluate(
				() => document.querySelector('main')?.clientHeight ?? 0,
			)
			if (box && box.y < clientHeight * 0.45) return
		}
		await page.evaluate(() => {
			const scroller = document.querySelector('main')
			scroller?.scrollBy({
				top: scroller.clientHeight * 0.4,
				behavior: 'instant',
			})
		})
		await page.waitForTimeout(150)
	}
	await expect(link).toBeVisible()
}

const openSeries = async (page: Page, name: string) => {
	await revealSeriesShelf(page, name)
	await shelfLink(page, name).click()
	await expect(
		page.getByRole('heading', { level: 1, name, exact: true }),
	).toBeVisible()
}

// Synthetic shelf with one single-volume series per group, named by number.
const numberedSeries = (length: number) =>
	Array.from({ length }, (_, index) => ({
		id: (index + 1).toString(16).padStart(64, '0'),
		name: '第1巻.epub',
		format: 'epub',
		size: 10,
		series: `シリーズ${String(index + 1).padStart(2, '0')}`,
		uploadedAt: '2024-01-01T00:00:00Z',
	}))

// Shelf covers in every sort mode are buttons that open the book directly.
const coverButtons = (region: Locator) =>
	region.getByRole('button', { name: /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/ })

const mockLibrary = async (
	page: Page,
	list: object[],
	archive?: Buffer,
	positions: object[] = [],
	readLater?: { saves: object[]; seriesSaves: object[] },
	failSeriesRemove: boolean | (() => boolean) = false,
	listDelay?: () => Promise<void>,
) => {
	const requests = { books: 0, readLater: 0 }
	const savedState = readLater ?? { saves: [], seriesSaves: [] }
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ positions }),
		}),
	)
	await page.route('**/api/reading-status', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ statuses: [] }),
		}),
	)
	await page.route('**/api/reading-status/*', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		}),
	)
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: list }),
		}),
	)
	await page.route('**/api/books/**', async (route) => {
		const url = new URL(route.request().url())
		if (url.pathname.endsWith('/cover'))
			return route.fulfill({ status: 404, body: 'Not found' })
		requests.books += 1
		if (!archive)
			return route.fulfill({ status: 500, body: 'unexpected book request' })
		return route.fulfill({
			status: 200,
			contentType: 'application/zip',
			body: archive,
		})
	})
	await page.route('**/api/read-later', async (route) => {
		if (route.request().method() === 'GET') requests.readLater += 1
		await listDelay?.()
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(savedState),
		})
	})
	await page.route('**/api/read-later-series/**', async (route) => {
		if (
			(typeof failSeriesRemove === 'function'
				? failSeriesRemove()
				: failSeriesRemove) &&
			route.request().method() === 'DELETE'
		)
			return route.fulfill({ status: 503, body: 'unavailable' })
		const name = decodeURIComponent(
			new URL(route.request().url()).pathname.split('/').at(-1)!,
		)
		if (route.request().method() === 'PUT')
			savedState.seriesSaves = [{ series: name, savedAt: 2_000_000_000 }]
		else
			savedState.seriesSaves = savedState.seriesSaves.filter(
				(entry) => (entry as { series: string }).series !== name,
			)
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	await page.route('**/api/read-later/*', async (route) => {
		const bookId = new URL(route.request().url()).pathname.split('/').at(-1)!
		const saves = savedState.saves.filter(
			(entry) => (entry as { bookId: string }).bookId !== bookId,
		)
		savedState.saves =
			route.request().method() === 'PUT'
				? [...saves, { bookId, savedAt: 2_000_000_001 }]
				: saves
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	return requests
}

const mockReadingStatuses = async (
	page: Page,
	initial: Record<string, 'reading' | 'finished'>,
) => {
	const statuses = new Map(
		Object.entries(initial).map(([bookId, status], index) => [
			bookId,
			{ status, updatedAt: 100 + index },
		]),
	)
	const writes: {
		method: string
		bookId: string
		body: unknown
		contentType?: string
	}[] = []
	await page.route('**/api/reading-status', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				statuses: [...statuses.entries()].map(([bookId, stored]) => ({
					bookId,
					...stored,
				})),
			}),
		}),
	)
	await page.route('**/api/reading-status/*', async (route) => {
		const request = route.request()
		const bookId = new URL(request.url()).pathname.split('/').at(-1)!
		if (request.method() === 'PUT') {
			const body = request.postDataJSON() as unknown
			writes.push({
				method: 'PUT',
				bookId,
				body,
				contentType: request.headers()['content-type'],
			})
			const status = (body as { status?: 'reading' | 'finished' }).status
			if (status) statuses.set(bookId, { status, updatedAt: 1000 })
			await route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					status: { bookId, ...statuses.get(bookId)! },
				}),
			})
			return
		}
		if (request.method() === 'POST') {
			writes.push({
				method: 'POST',
				bookId,
				body: request.postDataJSON(),
				contentType: request.headers()['content-type'],
			})
			if (!statuses.has(bookId))
				statuses.set(bookId, { status: 'reading', updatedAt: 1000 })
		}
		if (request.method() === 'DELETE') {
			writes.push({ method: 'DELETE', bookId, body: null })
			statuses.delete(bookId)
		}
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	return writes
}

test('bookshelf filters, groups, orders and fits mobile width', async ({
	page,
}) => {
	const coverRequests: string[] = []
	let bookRequests = 0
	await page.route('**/api/reading-positions', async (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				positions: [
					{ bookId: books[2]!.id, updatedAt: 200 },
					{ bookId: books[1]!.id, updatedAt: 100 },
					...Array.from({ length: 10 }, (_, index) => ({
						bookId: `${index}`.repeat(64),
						updatedAt: 300 - index,
					})),
				],
			}),
		}),
	)
	await page.route('**/api/books', async (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books }),
		}),
	)
	await page.route('**/api/books/**', async (route) => {
		bookRequests += 1
		await route.fulfill({ status: 500, body: 'unexpected book request' })
	})
	await page.route('**/api/books/*/cover**', async (route) => {
		const id = new URL(route.request().url()).pathname.split('/')[3]
		coverRequests.push(id)
		if (id === 'a'.repeat(64))
			return route.fulfill({
				status: 200,
				contentType: 'image/webp',
				body: coverWebp,
			})
		return route.fulfill({ status: 404, body: 'Not found' })
	})
	await page.goto('/bookshelf')
	await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()
	const footer = page.getByRole('contentinfo', {
		name: '本棚の絞り込みと表示設定',
	})
	const searchInput = footer.getByLabel('タイトル・シリーズ・著者で検索')
	await expect(
		page.getByRole('button', { name: '検索', exact: true }),
	).toHaveCount(0)
	await expect(searchInput).toBeVisible()
	await expect(footer.getByLabel('形式')).toHaveCount(0)
	await expect(footer.getByLabel('表示順')).toBeVisible()
	await expect(footer.getByRole('searchbox')).toHaveCount(1)
	await expect(page.getByRole('region', { name: '最近読んだ本' })).toHaveCount(
		0,
	)
	await expect(page.getByRole('link', { name: '履歴' })).toHaveAttribute(
		'href',
		'/history',
	)
	const all = page.getByRole('region', { name: 'すべての本' })
	const allBox = await all.boundingBox()
	const uploadBox = await page
		.getByRole('region', { name: '最近アップロードされた本' })
		.boundingBox()
	expect(allBox).not.toBeNull()
	expect(uploadBox).not.toBeNull()
	expect(allBox!.y).toBeLessThan(uploadBox!.y)
	const seriesHeading = all.getByRole('heading', {
		name: '星の旅 2 冊',
		exact: true,
	})
	const seriesHeadingLink = seriesHeading.getByRole('link', { name: /星の旅/ })
	await expect(seriesHeadingLink).toHaveAttribute(
		'href',
		'/bookshelf/series?name=%E6%98%9F%E3%81%AE%E6%97%85&from=%2Fbookshelf',
	)
	const seriesHeadingLinkBox = await seriesHeadingLink.boundingBox()
	expect(seriesHeadingLinkBox).not.toBeNull()
	expect(seriesHeadingLinkBox!.width).toBeGreaterThanOrEqual(24)
	expect(seriesHeadingLinkBox!.height).toBeGreaterThanOrEqual(24)
	const row = all.getByRole('list', { name: '星の旅の本' })
	const volumes = row.getByRole('button', {
		name: /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/,
	})
	await expect(volumes).toHaveCount(2)
	await expect(volumes.nth(0)).toHaveAccessibleName(/巻2/)
	await expect(volumes.nth(1)).toHaveAccessibleName(/巻10/)
	for (const volume of await volumes.all()) {
		const visibleText = await volume.evaluate((element) =>
			element instanceof HTMLElement
				? element.innerText.replace(/\s+/g, ' ').trim()
				: '',
		)
		expect(await volume.getAttribute('aria-label')).toContain(visibleText)
	}
	await expect(
		all.getByRole('heading', { name: /シリーズ未設定/ }),
	).toBeVisible()
	await expect(all.getByRole('heading', { level: 3 })).toHaveText([
		/月の森/,
		/星の旅/,
		/シリーズ未設定/,
	])

	const recent = page.getByRole('region', { name: '最近アップロードされた本' })
	const recentBooks = recent.getByRole('button', {
		name: /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/,
	})
	await expect(recentBooks).toHaveCount(3)
	await expect(page.getByLabel('シリーズ', { exact: true })).toHaveCount(0)
	await expect(recentBooks.nth(0)).toHaveAccessibleName(/別作品/)
	await expect(recentBooks.nth(1)).toHaveAccessibleName(/巻2/)
	await expect(recentBooks.nth(2)).toHaveAccessibleName(/巻10/)
	await expect(recent.getByRole('button', { name: /未分類/ })).toHaveCount(0)

	const loadedCover = page
		.locator(`img[src="/api/books/${'a'.repeat(64)}/cover"]`)
		.first()
	await expect
		.poll(() =>
			loadedCover.evaluate(
				(img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
			),
		)
		.toBe(true)
	const failedCover = all
		.getByRole('button', { name: /別作品/ })
		.locator(`img[src="/api/books/${'c'.repeat(64)}/cover"]`)
	await expect(failedCover).toBeHidden()
	const fallbackCoverTitle = all
		.getByRole('button', { name: /別作品/ })
		.locator('[data-title="別作品"]')
	await expect(fallbackCoverTitle).toBeVisible()
	await expect
		.poll(() =>
			fallbackCoverTitle.evaluate(
				(element) => getComputedStyle(element, '::before').content,
			),
		)
		.toBe('"別作品"')
	await expect(
		all.getByRole('button', { name: /未分類/ }).locator('img'),
	).toHaveCount(1)
	await expect.poll(() => new Set(coverRequests).size).toBe(4)
	expect(new Set(coverRequests)).toEqual(
		new Set(['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64), 'd'.repeat(64)]),
	)
	expect(bookRequests).toBe(0)

	await page.getByLabel('タイトル・シリーズ・著者で検索').fill('月の')
	await expect(coverButtons(all)).toHaveCount(1)
	await expect(coverButtons(all)).toHaveAccessibleName(/別作品/)
	await page.getByLabel('タイトル・シリーズ・著者で検索').fill('星の旅 別作品')
	await expect(all.getByText('条件に合う本はありません。')).toBeVisible()
	await page.getByRole('button', { name: '条件をクリア' }).click()
	await expect(coverButtons(all)).toHaveCount(4)
	await page.getByLabel('表示順').selectOption('newest')
	const ordered = coverButtons(all)
	await expect(ordered.nth(0)).toHaveAccessibleName(/別作品/)
	await expect(ordered.nth(1)).toHaveAccessibleName(/巻2/)
	await expect(ordered.nth(2)).toHaveAccessibleName(/巻10/)
	await expect(ordered.nth(3)).toHaveAccessibleName(/未分類/)
	await expect(all.getByRole('heading', { level: 3 })).toHaveText([
		/2024年3月1日/,
		/2024年2月1日/,
		/2024年1月1日/,
		/アップロード日未登録/,
	])
	await page.getByLabel('タイトル・シリーズ・著者で検索').fill('存在しない本')
	await expect(all.getByText('条件に合う本はありません。')).toBeVisible()
	await page.getByRole('button', { name: '条件をクリア' }).click()
	await expect(coverButtons(all)).toHaveCount(4)
	await expect(page.getByRole('button', { name: '条件をクリア' })).toBeHidden()
	await expect(page.getByLabel('タイトル・シリーズ・著者で検索')).toHaveValue(
		'',
	)

	await page.setViewportSize({ width: 320, height: 844 })
	const searchBox = await footer
		.getByLabel('タイトル・シリーズ・著者で検索')
		.boundingBox()
	expect(searchBox).not.toBeNull()
	expect(searchBox!.x + searchBox!.width).toBeLessThanOrEqual(320)

	await page.setViewportSize({ width: 390, height: 844 })
	await expect(
		footer.getByLabel('タイトル・シリーズ・著者で検索'),
	).toBeVisible()
	const recentCard = await recentBooks.first().boundingBox()
	expect(recentCard).not.toBeNull()
	expect(recentCard!.width).toBeGreaterThanOrEqual(140)
	expect(recentCard!.width).toBeLessThanOrEqual(220)
	const thirdCard = await recentBooks.nth(2).boundingBox()
	expect(thirdCard).not.toBeNull()
	expect(thirdCard!.y).toBeCloseTo(recentCard!.y, 0)
	const recentTrack = await recent
		.getByRole('list', { name: '最近アップロードされた本の一覧' })
		.evaluate((track: HTMLElement) => ({
			client: track.clientWidth,
			scroll: track.scrollWidth,
		}))
	expect(recentTrack.scroll > recentTrack.client).toBe(true)
	const dimensions = await page.evaluate(() => ({
		client: document.documentElement.clientWidth,
		scroll: document.documentElement.scrollWidth,
	}))
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
	const searchField = page.getByLabel('タイトル・シリーズ・著者で検索')
	await searchField.fill('巻')
	await page.getByLabel('表示順').selectOption('newest')
	await page.setViewportSize({ width: 720, height: 748 })
	await expect(
		recent.getByRole('button', {
			name: /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/,
		}),
	).toHaveCount(2)
	// 収まりきる場合も前へ／次へは常時表示され、無効状態になる。
	for (const name of [
		'最近アップロードされた本を前へ',
		'最近アップロードされた本を次へ',
	] as const) {
		await expect(recent.getByRole('button', { name })).toBeVisible()
		await expect(recent.getByRole('button', { name })).toBeDisabled()
	}
	// タイトル順・新しい順のすべての本はグリッド表示で、前へ／次へは無い（新しい順は年月日グループ）。
	for (const name of ['すべての本を前へ', 'すべての本を次へ'] as const) {
		await expect(all.getByRole('button', { name })).toHaveCount(0)
	}
	await expect(all.getByRole('heading', { name: /2024年2月1日/ })).toBeVisible()
	await expect(all.getByRole('heading', { name: /2024年1月1日/ })).toBeVisible()
	await expect(coverButtons(all)).toHaveCount(2)
	const firstResult = await ordered.nth(0).boundingBox()
	const secondResult = await ordered.nth(1).boundingBox()
	expect(firstResult).not.toBeNull()
	expect(secondResult).not.toBeNull()
	expect(secondResult!.y).toBeGreaterThan(firstResult!.y)
	await expect(searchField).toHaveValue('巻')
	await page.setViewportSize({ width: 390, height: 844 })
	await expect(searchField).toHaveValue('巻')
	await expect(page.getByLabel('表示順')).toHaveValue('newest')
	await expect(coverButtons(all)).toHaveCount(2)
	await page.getByRole('button', { name: '条件をクリア' }).click()
	await page.getByLabel('表示順').selectOption('series')
	await expect(coverButtons(all)).toHaveCount(4)
	await page.getByRole('main').evaluate((main) => {
		main.scrollTop = main.scrollHeight
	})
	const footerBox = await footer.boundingBox()
	const mainBox = await page.getByRole('main').boundingBox()
	const lastBookBox = await all
		.getByRole('button', {
			name: /未分類.*、(EPUB|ZIP)(、(?:未読|途中|完了))?$/,
		})
		.boundingBox()
	expect(footerBox).not.toBeNull()
	expect(mainBox).not.toBeNull()
	expect(lastBookBox).not.toBeNull()
	expect(footerBox!.y + footerBox!.height).toBeCloseTo(844, 0)
	expect(lastBookBox!.y + lastBookBox!.height).toBeLessThanOrEqual(
		footerBox!.y + 1,
	)
	expect(mainBox!.y + mainBox!.height).toBeLessThanOrEqual(footerBox!.y + 1)
})

test('restores the bookshelf catalog after a reload without the list API', async ({
	page,
}) => {
	await mockLibrary(page, books)
	await page.goto('/bookshelf')
	const card = page
		.getByRole('button', { name: '巻10.epub、EPUB、未読' })
		.first()
	await expect(card).toBeVisible()
	const snapshotRows = () =>
		page.evaluate(async () => {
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
	await expect.poll(snapshotRows).toBe(books.length)

	await page.route('**/api/books', (route) => route.abort())
	await page.reload()

	await expect(card).toBeVisible()
})

test('reverse keyboard navigation reaches recently uploaded books', async ({
	page,
}) => {
	await mockLibrary(page, books)
	await page.goto('/bookshelf')
	await page.getByRole('button', { name: '表示設定を隠す' }).focus()
	await page.keyboard.press('Shift+Tab')
	const recent = page.getByRole('region', { name: '最近アップロードされた本' })
	await expect
		.poll(() =>
			recent.evaluate((element) => element.contains(document.activeElement)),
		)
		.toBe(true)
})

test('bookshelf shows and filters reading status icons', async ({ page }) => {
	const shelf = books.slice(0, 3)
	await mockLibrary(page, shelf)
	await mockReadingStatuses(page, {
		[books[0]!.id]: 'finished',
		[books[1]!.id]: 'reading',
	})
	await page.goto('/bookshelf')
	await expect(
		page.getByText('未読 1 冊 · 途中 1 冊 · 完了 1 冊'),
	).toBeVisible()

	const all = page.getByRole('region', { name: 'すべての本' })
	const finished = all.getByRole('button', {
		name: '巻10.epub、EPUB、完了',
	})
	await expect(finished).toHaveAttribute('data-status', 'finished')
	expect(
		await finished.evaluate(
			(element) => getComputedStyle(element, '::after').maskImage,
		),
	).toContain('data:image/svg+xml')
	const reading = all.getByRole('button', { name: '巻2.epub、EPUB、途中' })
	await expect(reading).toHaveAttribute('data-status', 'reading')
	expect(
		await reading.evaluate(
			(element) => getComputedStyle(element, '::after').maskImage,
		),
	).toContain('data:image/svg+xml')
	const unread = all.getByRole('button', {
		name: '別作品.zip、ZIP、未読',
		exact: true,
	})
	await expect(unread).toHaveAttribute('data-status', 'unread')
	expect(
		await unread.evaluate(
			(element) => getComputedStyle(element, '::after').maskImage,
		),
	).toContain('data:image/svg+xml')

	await page.getByLabel('読書状態').selectOption('unread')
	const visibleBooks = all.getByRole('button', { name: /、(EPUB|ZIP)/ })
	await expect(visibleBooks).toHaveCount(1)
	await expect(visibleBooks.first()).toHaveAccessibleName(
		'別作品.zip、ZIP、未読',
	)
	await page.getByRole('button', { name: '条件をクリア' }).click()
	await expect(visibleBooks).toHaveCount(3)

	await openSeries(page, '星の旅')
	await expect(page.getByRole('combobox', { name: /の読書状態/ })).toHaveCount(
		0,
	)
})

test('zip reader reports finished only after a user reaches the last page', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 })
	const archive = await makeZip(3)
	const book = {
		id: createHash('sha256').update(archive).digest('hex'),
		name: '三ページ.zip',
		format: 'zip',
		size: archive.length,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	await mockLibrary(page, [book], archive)
	const writes = await mockReadingStatuses(page, {})
	await page.goto('/bookshelf')
	await page
		.getByRole('region', { name: '最近アップロードされた本' })
		.getByRole('button', { name: '三ページ.zip、ZIP' })
		.click()
	await expect(page.getByRole('img', { name: '画像 1 / 3' })).toBeVisible()
	expect(writes).toHaveLength(0)

	await turnPage(page, true)
	await expect(page.getByRole('img', { name: '画像 2 / 3' })).toBeVisible()
	await expect.poll(() => writes.length).toBe(1)
	expect(writes).toHaveLength(1)
	expect(writes[0]?.method).toBe('POST')
	expect(writes[0]?.bookId).toBe(book.id)
	expect(writes[0]?.contentType).toBe('application/json')
	expect(typeof (writes[0]!.body as { reportedAt?: unknown }).reportedAt).toBe(
		'number',
	)

	await turnPage(page, true)
	await expect(page.getByRole('img', { name: '画像 3 / 3' })).toBeVisible()
	await expect.poll(() => writes.length).toBe(2)
	expect(writes).toHaveLength(2)
	expect(writes[1]?.method).toBe('PUT')
	expect(writes[1]?.bookId).toBe(book.id)
	expect(writes[1]?.body).toMatchObject({ status: 'finished' })
	expect(writes[1]?.contentType).toBe('application/json')
	expect(typeof (writes[1]!.body as { reportedAt?: unknown }).reportedAt).toBe(
		'number',
	)
})

test('zip reader finishes on the first turn for a two-page book', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 })
	const archive = await makeZip(2)
	const book = {
		id: createHash('sha256').update(archive).digest('hex'),
		name: '二ページ.zip',
		format: 'zip',
		size: archive.length,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	await mockLibrary(page, [book], archive)
	const writes = await mockReadingStatuses(page, {})
	await page.goto('/bookshelf')
	await page
		.getByRole('region', { name: '最近アップロードされた本' })
		.getByRole('button', { name: '二ページ.zip、ZIP' })
		.click()
	await expect(page.getByRole('img', { name: '画像 1 / 2' })).toBeVisible()
	expect(writes).toHaveLength(0)

	await turnPage(page, true)
	await expect(page.getByRole('img', { name: '画像 2 / 2' })).toBeVisible()
	await expect.poll(() => writes.length).toBe(1)
	expect(writes).toHaveLength(1)
	expect(writes[0]).toMatchObject({
		method: 'PUT',
		bookId: book.id,
		body: { status: 'finished' },
	})
	expect(writes.some((write) => write.method === 'POST')).toBe(false)
})

test('keeps a long series in one scrollable carousel row at phone width', async ({
	page,
}) => {
	const seriesName = '長いシリーズ名'.repeat(6)
	const volumes = Array.from({ length: 8 }, (_, index) => ({
		id: `${index}`.repeat(64),
		name: `連作 ${index + 1}.epub`,
		format: 'epub',
		size: 10,
		series: seriesName,
	}))
	await mockLibrary(page, volumes)
	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto('/bookshelf')
	const row = page.getByRole('list', { name: `${seriesName}の本` })
	const cards = row.getByRole('button', {
		name: /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/,
	})
	await expect(cards).toHaveCount(2)
	const first = await cards.first().boundingBox()
	const last = await cards.last().boundingBox()
	expect(first).not.toBeNull()
	expect(last).not.toBeNull()
	expect(last!.y).toBeCloseTo(first!.y, 0)
	const overflows = await row.evaluate(
		(track) => track.scrollWidth > track.clientWidth,
	)
	expect(overflows).toBe(true)
	const dimensions = await page.evaluate(() => ({
		client: document.documentElement.clientWidth,
		scroll: document.documentElement.scrollWidth,
	}))
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
	const previous = page.getByRole('button', { name: `${seriesName}を前へ` })
	const next = page.getByRole('button', { name: `${seriesName}を次へ` })
	await expect(previous).toBeDisabled()
	await next.click()
	await expect(cards).toHaveCount(8)
	await expect(previous).toBeEnabled()
	await previous.click()
	await expect(previous).toBeDisabled()
	await expect(
		page.getByRole('heading', { name: seriesName }).getByRole('link'),
	).toBeVisible()
})

test('limits initial carousel cards at tablet width', async ({ browser }) => {
	const context = await browser.newContext({
		viewport: { width: 800, height: 1150 },
		deviceScaleFactor: 1.75,
		hasTouch: true,
		isMobile: true,
	})
	const page = await context.newPage()
	try {
		const shelf = Array.from({ length: 8 }, (_, index) => ({
			id: (index + 1).toString(16).padStart(64, '0'),
			name: `横並び ${index + 1}.epub`,
			format: 'epub',
			size: 10,
			series: '横並び',
			uploadedAt: `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
		}))
		await mockLibrary(page, shelf)
		await page.goto('/bookshelf')
		const cardPattern = /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/
		const seriesCards = page
			.getByRole('list', { name: '横並びの本' })
			.getByRole('button', { name: cardPattern })
		const recentCards = page
			.getByRole('list', { name: '最近アップロードされた本の一覧' })
			.getByRole('button', { name: cardPattern })
		await expect(seriesCards).toHaveCount(4)
		await expect(recentCards).toHaveCount(4)

		await seriesCards.nth(3).focus()
		await expect(seriesCards).toHaveCount(8)
		await recentCards.nth(3).focus()
		await expect(recentCards).toHaveCount(8)
	} finally {
		await context.close()
	}
})

test('caps an exactly fitting tablet shelf at four books and expands on scroll', async ({
	browser,
}) => {
	const context = await browser.newContext({
		viewport: { width: 848, height: 1150 },
		deviceScaleFactor: 1.75,
		hasTouch: true,
		isMobile: true,
	})
	const page = await context.newPage()
	try {
		const shelf = Array.from({ length: 6 }, (_, index) => ({
			id: (index + 1).toString(16).padStart(64, '0'),
			name: `ちょうど ${index + 1}.epub`,
			format: 'epub',
			size: 10,
			series: 'ちょうど',
			uploadedAt: `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
		}))
		await mockLibrary(page, shelf)
		await page.goto('/bookshelf')
		const row = page.getByRole('list', { name: 'ちょうどの本' })
		const cards = row.getByRole('button', {
			name: /、EPUB(、(?:未読|途中|完了))?$/,
		})
		await expect(cards).toHaveCount(4)
		// The hidden spacer keeps 1px of overflow so a touch scroll can expand the row.
		await expect
			.poll(() =>
				row.evaluate((track) => track.scrollWidth - track.clientWidth),
			)
			.toBeGreaterThan(0)
		await row.evaluate((track) => {
			track.scrollLeft = 1
		})
		await expect(cards).toHaveCount(6)
	} finally {
		await context.close()
	}
})

test('keeps focus in a shelf that scrolls offscreen', async ({ page }) => {
	const fillerSeries = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12]
	const fillers = fillerSeries.map((seriesNumber, index) => ({
		id: (index + 1).toString(16).padStart(64, '0'),
		name: `filler ${seriesNumber}.epub`,
		format: 'epub',
		size: 10,
		series: `series-${String(seriesNumber).padStart(2, '0')}`,
		uploadedAt: '2024-01-01T00:00:00Z',
	}))
	const targetSeries = 'series-04'
	const targets = Array.from({ length: 8 }, (_, index) => ({
		id: `f${index}`.padEnd(64, '0'),
		name: `target ${index + 1}.epub`,
		format: 'epub',
		size: 10,
		series: targetSeries,
		uploadedAt: '2024-01-01T00:00:00Z',
	}))
	await mockLibrary(page, [...fillers, ...targets])
	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto('/bookshelf')
	await revealSeriesShelf(page, 'series-04')
	await expect(
		page.getByRole('heading', { name: `${targetSeries} 8 冊` }),
	).toBeVisible()
	const distantCard = page
		.locator('[data-series-shelf="series-07"]')
		.getByRole('button', { name: 'filler 7.epub、EPUB、未読' })
	await revealSeriesShelf(page, 'series-07')
	await expect(distantCard).toBeVisible()
	await revealSeriesShelf(page, 'series-04')
	const card = page
		.locator('[data-series-shelf="series-04"]')
		.getByRole('button', { name: 'target 1.epub、EPUB、未読' })
	await expect(card).toBeVisible()
	await card.focus()

	await page.evaluate(() => {
		const scroller = document.querySelector('main')
		if (scroller)
			scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'instant' })
	})
	await expect(
		page.getByRole('button', { name: 'filler 12.epub、EPUB、未読' }),
	).toBeVisible()
	await expect(distantCard).toHaveCount(0)
	await expect(card).toBeFocused()
	await page.evaluate(() => {
		const scroller = document.querySelector('main')
		if (scroller) scroller.scrollTo({ top: 0, behavior: 'instant' })
	})
	await expect(card).toBeFocused()
})

test('keeps carousel scroll position when a filtered shelf becomes eager', async ({
	page,
}) => {
	const fillers = Array.from({ length: 8 }, (_, index) => ({
		id: (index + 1).toString(16).padStart(64, '0'),
		name: `filler ${index + 1}.epub`,
		format: 'epub',
		size: 10,
		series: `series-${String(index + 1).padStart(2, '0')}`,
		uploadedAt: '2024-01-01T00:00:00Z',
	}))
	const targetSeries = 'series-09'
	const targetVolumes = Array.from({ length: 8 }, (_, index) => ({
		id: (index + 101).toString(16).padStart(64, '0'),
		name: `target ${index + 1}.epub`,
		format: 'epub',
		size: 10,
		series: targetSeries,
		uploadedAt: '2024-01-01T00:00:00Z',
	}))
	await mockLibrary(page, [...fillers, ...targetVolumes])
	await page.setViewportSize({ width: 390, height: 844 })
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await page.goto('/bookshelf')
	const row = page.getByRole('list', { name: `${targetSeries}の本` })
	await expect(row).toHaveCount(0)

	await page.getByLabel('タイトル・シリーズ・著者で検索').fill('target')
	await expect(row).toBeVisible()
	await row.scrollIntoViewIfNeeded()
	await page.getByRole('button', { name: `${targetSeries}を次へ` }).click()
	await expect
		.poll(() => row.evaluate((track) => track.scrollLeft))
		.toBeGreaterThan(0)
	const scrollLeft = await row.evaluate((track) => track.scrollLeft)

	await page.getByRole('button', { name: '条件をクリア' }).click()
	await expect(row).toBeVisible()
	expect(await row.evaluate((track) => track.scrollLeft)).toBeCloseTo(
		scrollLeft,
		0,
	)
})

test('series detail keeps exact names, volumes and reader return through direct URLs', async ({
	page,
}) => {
	const archive = await makeZip()
	const seriesName = 'A/B #?% 星'
	const shelf = [
		{
			id: '1'.repeat(64),
			name: '巻10.zip',
			format: 'zip',
			size: archive.length,
			series: seriesName,
			author: '星野 文',
		},
		{
			id: '2'.repeat(64),
			name: '巻2.zip',
			format: 'zip',
			size: archive.length,
			series: seriesName,
			author: '星野 文',
		},
		{
			id: '3'.repeat(64),
			name: '別作品.zip',
			format: 'zip',
			size: archive.length,
			series: '月の森',
			author: '別の著者',
		},
	]
	const requests = await mockLibrary(page, shelf, archive)
	await page.goto('/bookshelf')
	await page.getByLabel('タイトル・シリーズ・著者で検索').fill('巻2')
	const all = page.getByRole('region', { name: 'すべての本' })
	await expect(coverButtons(all)).toHaveCount(1)
	await shelfLink(page, seriesName).click()

	await expect(page).toHaveURL(/\/bookshelf\/series\?name=/)
	const detailUrl = page.url()
	const parsed = new URL(detailUrl)
	expect(parsed.pathname).toBe('/bookshelf/series')
	expect(parsed.searchParams.get('name')).toBe(seriesName)
	await expect(
		page.getByRole('heading', { level: 1, name: seriesName, exact: true }),
	).toBeVisible()
	await expect(page.getByText('著者: 星野 文', { exact: true })).toBeVisible()
	await expect(page.getByText('別の著者')).toHaveCount(0)
	const list = page.getByRole('list', { name: `${seriesName}の収録本` })
	const openVolumes = list.getByRole('button', {
		name: /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/,
	})
	await expect(list.getByRole('button')).toHaveCount(4)
	await expect(openVolumes).toHaveCount(2)
	await expect(openVolumes.nth(0)).toHaveAccessibleName(/巻2/)
	await expect(openVolumes.nth(1)).toHaveAccessibleName(/巻10/)
	await expect.poll(() => requests.books).toBe(0)

	await openVolumes.nth(0).click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	await expect(
		page.getByRole('heading', { level: 1, name: seriesName }),
	).toBeHidden()
	await expect.poll(() => requests.books).toBe(1)
	await page.getByRole('button', { name: '設定' }).click()
	await expect(
		page.getByRole('heading', { name: '表示', exact: true }),
	).toBeVisible()
	await page.getByRole('button', { name: '読書に戻る' }).click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await expect(page).toHaveURL(detailUrl)

	await page.goto(detailUrl)
	await expect(
		page.getByRole('heading', { level: 1, name: seriesName, exact: true }),
	).toBeVisible()
	await expect(
		page
			.getByRole('list', { name: `${seriesName}の収録本` })
			.getByRole('button'),
	).toHaveCount(4)
	await page.getByRole('link', { name: '戻る' }).click()
	await expect(page).toHaveURL((url) => isSeriesReturn(url, seriesName))
	await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()

	await page.goto('/bookshelf/series?name=' + encodeURIComponent('存在しない'))
	await expect(
		page.getByText('このシリーズの本は見つかりません。'),
	).toBeVisible()
	const missingHref = await page
		.getByRole('link', { name: '戻る' })
		.getAttribute('href')
	const missingBack = new URL(missingHref!, page.url())
	expect(missingBack.pathname).toBe('/bookshelf')
	expect(missingBack.searchParams.get('from')).toBe('series')
	expect(missingBack.searchParams.get('name')).toBe('存在しない')

	await page.goto('/bookshelf/series')
	await expect(
		page.getByRole('heading', {
			level: 1,
			name: 'シリーズ未設定',
			exact: true,
		}),
	).toBeVisible()
	await expect(page.getByRole('link', { name: '戻る' })).toHaveAttribute(
		'href',
		'/bookshelf?from=series',
	)
})

test('same-author series section lists related series after volumes at phone width', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 })
	const longName = `長い${'X'.repeat(120)}`
	const shelf = [
		{
			id: '1'.repeat(64),
			name: '巻1.epub',
			format: 'epub',
			size: 10,
			series: '星の旅',
			authors: ['星野 文', '共同 著者'],
		},
		{
			id: '2'.repeat(64),
			name: '巻2.epub',
			format: 'epub',
			size: 10,
			series: '星の旅',
			author: '別の著者',
		},
		{
			id: '3'.repeat(64),
			name: '別1.epub',
			format: 'epub',
			size: 10,
			series: longName,
			author: '星野 文',
		},
		{
			id: '4'.repeat(64),
			name: '海1.epub',
			format: 'epub',
			size: 10,
			series: '海の話',
			authors: ['海の人', '共同 著者'],
		},
		{
			id: '5'.repeat(64),
			name: '月1.epub',
			format: 'epub',
			size: 10,
			series: '月の森',
			author: 'ほかの人',
		},
		{
			id: '6'.repeat(64),
			name: '未分類.epub',
			format: 'epub',
			size: 10,
			author: '星野 文',
		},
	]
	await mockLibrary(page, shelf)
	await page.goto(
		'/bookshelf/series?name=' +
			encodeURIComponent('星の旅') +
			'&from=%2Fbookshelf',
	)
	const list = page.getByRole('list', { name: '星の旅の収録本' })
	const related = page.getByRole('region', { name: '同じ著者の別シリーズ' })
	await expect(related).toBeVisible()
	await expect(
		page.getByText('著者: 星野 文、共同 著者、別の著者', { exact: true }),
	).toBeVisible()
	const listBox = await list.boundingBox()
	const relatedBox = await related.boundingBox()
	expect(listBox!.y + listBox!.height).toBeLessThanOrEqual(relatedBox!.y)
	const carousel = related.getByRole('list', {
		name: '同じ著者の別シリーズの一覧',
	})
	await expect(carousel).toBeVisible()
	expect(
		await carousel.evaluate((track) => track.scrollWidth > track.clientWidth),
	).toBe(true)
	await expect(
		related.getByRole('button', { name: '同じ著者の別シリーズを前へ' }),
	).toBeVisible()
	await expect(
		related.getByRole('button', { name: '同じ著者の別シリーズを次へ' }),
	).toBeVisible()
	await expect(
		related.locator(`img[src="/api/books/${'4'.repeat(64)}/cover"]`),
	).toHaveCount(1)
	const links = related.getByRole('link')
	await expect(links).toHaveCount(2)
	await expect(
		related.getByRole('link', { name: '海の話', exact: true }),
	).toBeVisible()
	await expect(
		related.getByRole('link', { name: longName, exact: true }),
	).toBeVisible()
	expect(
		await related.evaluate(
			(element) => element.scrollWidth <= element.clientWidth,
		),
	).toBe(true)
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth,
		),
	).toBe(true)

	await related.getByRole('link', { name: '海の話', exact: true }).click()
	await expect(page).toHaveURL(
		(url) =>
			url.pathname === '/bookshelf/series' &&
			url.searchParams.get('name') === '海の話' &&
			url.searchParams.get('from') === '/bookshelf',
	)
	await expect(
		page.getByRole('heading', { level: 1, name: '海の話', exact: true }),
	).toBeVisible()

	await page.goto('/bookshelf/series?name=' + encodeURIComponent('月の森'))
	await expect(page.getByRole('list', { name: '月の森の収録本' })).toBeVisible()
	await expect(
		page.getByRole('region', { name: '同じ著者の別シリーズ' }),
	).toHaveCount(0)
})

test('bookshelf omits the recently-read shelf and links to the history page', async ({
	page,
}) => {
	const recentBooks = Array.from({ length: 20 }, (_, index) => ({
		id: index.toString(16).padStart(64, '0'),
		name: `既読 ${index}.epub`,
		format: 'epub',
		size: 10,
	}))
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: recentBooks }),
		}),
	)
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				positions: recentBooks.map(({ id }, index) => ({
					bookId: id,
					updatedAt: index + 1,
				})),
			}),
		}),
	)
	await page.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.goto('/bookshelf')
	await expect(page.getByRole('region', { name: '最近読んだ本' })).toHaveCount(
		0,
	)
	await expect(page.getByRole('link', { name: '履歴' })).toHaveAttribute(
		'href',
		'/history',
	)
	const all = page.getByRole('region', { name: 'すべての本' })
	const unassigned = all.getByRole('list', { name: 'シリーズ未設定の本' })
	const unassignedBooks = unassigned.getByRole('button', {
		name: /、(EPUB|ZIP)(、(?:未読|途中|完了))?$/,
	})
	await expect(unassignedBooks).toHaveCount(6)
	await unassigned.evaluate((element) => {
		element.scrollLeft = element.scrollWidth
	})
	await expect(unassignedBooks).toHaveCount(20)
})

test('series detail shows the last read volume and resumes it in the reader', async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 })
	const archive = await makeZip()
	const seriesName = '星の旅'
	const latestName = `巻10-${'x'.repeat(120)}.zip`
	const shelf = [
		{
			id: '1'.repeat(64),
			name: latestName,
			format: 'zip',
			size: archive.length,
			series: seriesName,
		},
		{
			id: '2'.repeat(64),
			name: '巻2.zip',
			format: 'zip',
			size: archive.length,
			series: seriesName,
		},
		{
			id: '3'.repeat(64),
			name: '別作品.zip',
			format: 'zip',
			size: archive.length,
			series: '月の森',
		},
	]
	const positions = [
		{ bookId: '2'.repeat(64), updatedAt: 1_767_225_600 },
		{ bookId: '1'.repeat(64), updatedAt: 1_767_229_200 },
		{ bookId: '3'.repeat(64), updatedAt: 1_767_232_800 },
	]
	await mockLibrary(page, shelf, archive, positions)
	await page.goto(`/bookshelf/series?name=${encodeURIComponent(seriesName)}`)
	const resume = page.getByRole('button', { name: `続きを読む、${latestName}` })
	await expect(resume).toBeVisible()
	// The series save action stays pinned to the title's first line instead of
	// floating on the heading row's vertical center.
	const detailTitle = page.getByRole('heading', {
		level: 1,
		name: seriesName,
	})
	const seriesSave = page.getByRole('button', {
		name: `${seriesName}シリーズを後で読むために保存`,
	})
	const titleBox = await detailTitle.boundingBox()
	const saveBox = await seriesSave.boundingBox()
	expect(titleBox).not.toBeNull()
	expect(saveBox).not.toBeNull()
	expect(saveBox!.y - titleBox!.y).toBeGreaterThanOrEqual(0)
	expect(saveBox!.y - titleBox!.y).toBeLessThanOrEqual(8)
	const rowBox = await detailTitle.evaluate((heading): { height: number } => {
		const { height } = heading.parentElement!.getBoundingClientRect()
		return { height }
	})
	// Button outer height is 36px + 4px offset; the row must not inflate beyond it.
	expect(rowBox.height - Math.max(titleBox!.height, 40)).toBeLessThanOrEqual(8)
	const widths = await page.evaluate(() => ({
		scroll: document.documentElement.scrollWidth,
		client: document.documentElement.clientWidth,
	}))
	expect(widths.scroll).toBeLessThanOrEqual(widths.client)
	await expect(page.getByText('別作品')).toHaveCount(0)
	const list = page.getByRole('list', { name: `${seriesName}の収録本` })
	const current = list.locator('li[aria-current="true"]')
	await expect(current).toHaveCount(1)
	await expect(current).toContainText('巻10')
	await resume.click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()

	// Reading another volume elsewhere, then closing the reader, refreshes the mark.
	positions[0] = { bookId: '2'.repeat(64), updatedAt: 1_767_240_000 }
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await expect(
		page.getByRole('button', { name: '続きを読む、巻2.zip' }),
	).toBeVisible()
	await expect(current).toContainText('巻2')
})

test('series return scrolls the shelf group to the top after groups shift above it', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 640 })
	const shelf = numberedSeries(8)
	await mockLibrary(page, shelf)
	await page.goto('/bookshelf')
	const scroller = page.getByRole('main')
	const target = shelfLink(page, 'シリーズ04')
	await revealSeriesShelf(page, 'シリーズ04')
	await expect(target).toBeVisible()
	// Move the target heading down to roughly 240px below the scroller top.
	const offset = await topInMain(target)
	await scroller.evaluate((main, shift) => {
		main.scrollTop += shift
	}, offset - 240)
	await expect.poll(() => topInMain(target)).toBeGreaterThan(120)

	await target.click()
	await expect(
		page.getByRole('heading', { level: 1, name: 'シリーズ04', exact: true }),
	).toBeVisible()
	// Two volumes sorting before the target push its group down while away.
	shelf.push(
		...['00 追加1', '00 追加2'].map((series, index) => ({
			id: (index + 100).toString(16).padStart(64, '0'),
			name: '追加.epub',
			format: 'epub',
			size: 10,
			series,
			uploadedAt: '2024-01-01T00:00:00Z',
		})),
	)

	await page.getByRole('link', { name: '戻る' }).click()
	await expect(target).toBeInViewport()
	await expect.poll(() => topInMain(target)).toBeLessThanOrEqual(24)
	await expect(page).toHaveURL((url) => isSeriesReturn(url, 'シリーズ04'))

	await page.goto('/bookshelf')
	await expect(page.locator('[data-series-shelf="シリーズ04"]')).toHaveCount(0)
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollTop))
		.toBe(0)
})

test('explicit series return scrolls only the shelf and keeps the resume card in the outer page', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 640 })
	await page.addInitScript(() =>
		localStorage.setItem(
			'shiori.reader.last-session.v1',
			JSON.stringify({
				bookId: 'f'.repeat(64),
				name: '読みかけ.epub',
				format: 'epub',
				updatedAt: 1,
			}),
		),
	)
	await mockLibrary(page, numberedSeries(9))
	await page.goto('/bookshelf/series?name=' + encodeURIComponent('シリーズ05'))
	const resume = page.getByRole('region', { name: '前回の続き' })
	await expect(resume).toBeInViewport()
	await page.getByRole('link', { name: '戻る' }).click()
	await expect(shelfLink(page, 'シリーズ05')).toBeInViewport()
	await expect(resume).toBeInViewport()
	expect(await page.evaluate(() => window.scrollY)).toBe(0)
	await expect
		.poll(() => page.getByRole('main').evaluate((main) => main.scrollTop))
		.toBeGreaterThan(0)
})

test('native back scrolls to the series last opened from that shelf entry', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 640 })
	await mockLibrary(page, numberedSeries(9))
	await page.goto('/bookshelf')
	await openSeries(page, 'シリーズ02')
	await page.getByRole('link', { name: '戻る' }).click()
	await expect(shelfLink(page, 'シリーズ02')).toBeInViewport()
	await openSeries(page, 'シリーズ07')
	await page.goBack()
	await expect(shelfLink(page, 'シリーズ07')).toBeInViewport()
	await expect(shelfLink(page, 'シリーズ02')).not.toBeInViewport()

	// A normal shelf entry (no return URL) scrolls on its first native back.
	await page.goto('/bookshelf')
	await openSeries(page, 'シリーズ09')
	await page.goBack()
	await expect(shelfLink(page, 'シリーズ09')).toBeInViewport()
})

test('read-later state is shared across home, shelf, and series navigation', async ({
	page,
}) => {
	const requests = await mockLibrary(page, books)
	await page.goto('/')
	await expect.poll(() => requests.readLater).toBe(1)

	await page.getByRole('link', { name: '本棚', exact: true }).click()
	await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()
	await openSeries(page, '星の旅')

	expect(requests.readLater).toBe(1)
})

test('bookshelf saves a named series without downloading volumes and removes only the series save', async ({
	page,
}) => {
	const seriesName = '星/旅 シリーズ'
	const separateBook = { bookId: 'd'.repeat(64), savedAt: 1_900_000_000 }
	const state = { saves: [separateBook], seriesSaves: [] as object[] }
	const shelf = [
		{
			id: 'a'.repeat(64),
			name: '巻1.epub',
			format: 'epub',
			size: 10,
			series: seriesName,
		},
		{
			id: separateBook.bookId,
			name: '別に保存.epub',
			format: 'epub',
			size: 10,
		},
	]
	const requests = await mockLibrary(page, shelf, undefined, [], state)
	const writes: string[] = []
	page.on('request', (request) => {
		if (request.method() === 'PUT' || request.method() === 'DELETE')
			writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
	})
	await page.goto('/bookshelf')
	const toggleName = `${seriesName}シリーズを後で読むために保存`
	const toggle = page.getByRole('button', { name: toggleName, exact: true })
	await expect(toggle).toBeVisible()
	await toggle.click()
	await expect(
		page.getByRole('button', {
			name: `${seriesName}シリーズの保存済みを取り消す`,
			exact: true,
		}),
	).toBeVisible()
	await expect
		.poll(() => writes)
		.toContain(`PUT /api/read-later-series/${encodeURIComponent(seriesName)}`)
	expect(writes).toEqual([
		`PUT /api/read-later-series/${encodeURIComponent(seriesName)}`,
	])
	expect(requests.books).toBe(0)
	const later = page.getByRole('region', { name: '後で読む' })
	const seriesLink = later.getByRole('link', { name: seriesName, exact: true })
	const seriesHref = new URL(
		(await seriesLink.getAttribute('href'))!,
		page.url(),
	)
	expect(seriesHref.pathname).toBe('/bookshelf/series')
	expect(seriesHref.searchParams.get('name')).toBe(seriesName)
	expect(seriesHref.searchParams.get('from')).toBe('/bookshelf')
	await expect(later.getByText(seriesName, { exact: true })).toBeVisible()
	await expect(
		later.locator(`img[src="/api/books/${'a'.repeat(64)}/cover"]`),
	).toHaveAttribute('alt', '')
	await later
		.getByRole('button', { name: `${seriesName}シリーズを後で読むから削除` })
		.click()
	await expect
		.poll(() => writes)
		.toContain(
			`DELETE /api/read-later-series/${encodeURIComponent(seriesName)}`,
		)
	await expect(
		later.getByRole('button', { name: '別に保存.epubを後で読むから削除' }),
	).toBeVisible()
	await expect(
		later.getByRole('link', { name: seriesName, exact: true }),
	).toHaveCount(0)
	expect(writes).toEqual([
		`PUT /api/read-later-series/${encodeURIComponent(seriesName)}`,
		`DELETE /api/read-later-series/${encodeURIComponent(seriesName)}`,
	])
	expect(state.saves).toEqual([separateBook])
})

test('series detail keeps an orphaned saved series when pressing save', async ({
	page,
}) => {
	const seriesName = '失われたシリーズ'
	const state = {
		saves: [] as object[],
		seriesSaves: [{ series: seriesName, savedAt: 1_999_999_999 }],
	}
	await mockLibrary(
		page,
		[
			{
				id: 'a'.repeat(64),
				name: '別の本.epub',
				format: 'epub',
				size: 10,
				series: '別のシリーズ',
			},
		],
		undefined,
		[],
		state,
	)
	const writes: string[] = []
	page.on('request', (request) => {
		if (request.method() === 'PUT' || request.method() === 'DELETE')
			writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
	})
	await page.goto(`/bookshelf/series?name=${encodeURIComponent(seriesName)}`)
	await expect(page.getByText('0 冊')).toBeVisible()
	await page
		.getByRole('button', {
			name: `${seriesName}シリーズを後で読むために保存`,
			exact: true,
		})
		.click()
	await expect
		.poll(() => writes)
		.toEqual([`PUT /api/read-later-series/${encodeURIComponent(seriesName)}`])
	expect(state.seriesSaves).toEqual([
		{ series: seriesName, savedAt: 2_000_000_000 },
	])
})

test('series detail toggles the series and saves a volume as a book, preserving failed series removal', async ({
	page,
}) => {
	test.slow()
	const archive = await makeZip()
	const seriesName = '星/旅 シリーズ'
	const shelf = [
		{
			id: 'a'.repeat(64),
			name: '巻1.zip',
			format: 'zip',
			size: archive.length,
			series: seriesName,
		},
		{
			id: 'b'.repeat(64),
			name: '巻2.zip',
			format: 'zip',
			size: archive.length,
			series: seriesName,
		},
	]
	const state = { saves: [] as object[], seriesSaves: [] as object[] }
	let failRemove = false
	const requests = await mockLibrary(
		page,
		shelf,
		archive,
		[],
		state,
		() => failRemove,
	)
	const writes: string[] = []
	page.on('request', (request) => {
		if (request.method() === 'PUT' || request.method() === 'DELETE')
			writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
	})
	await page.goto(`/bookshelf/series?name=${encodeURIComponent(seriesName)}`)
	const list = page.getByRole('list', { name: `${seriesName}の収録本` })
	await expect(list.getByRole('button', { name: /巻/ })).toHaveCount(4)
	const saveName = `${seriesName}シリーズを後で読むために保存`
	const removeName = `${seriesName}シリーズの保存済みを取り消す`
	await page.getByRole('button', { name: saveName, exact: true }).click()
	await expect(
		page.getByRole('button', { name: removeName, exact: true }),
	).toBeVisible()
	await page.getByRole('button', { name: removeName, exact: true }).click()
	await expect(
		page.getByRole('button', { name: saveName, exact: true }),
	).toBeVisible()
	await page.getByRole('button', { name: saveName, exact: true }).click()
	await expect(
		page.getByRole('button', { name: removeName, exact: true }),
	).toBeVisible()
	failRemove = true
	await page.getByRole('button', { name: removeName, exact: true }).click()
	await expect(page.getByRole('alert')).toHaveText(
		'シリーズを後で読むから削除できませんでした。通信状況を確認して、もう一度お試しください。',
	)
	await expect(
		page.getByRole('button', { name: removeName, exact: true }),
	).toBeVisible()
	expect(state.seriesSaves).toEqual([
		{ series: seriesName, savedAt: 2_000_000_000 },
	])
	const encoded = encodeURIComponent(seriesName)
	expect(writes).toEqual([
		`PUT /api/read-later-series/${encoded}`,
		`DELETE /api/read-later-series/${encoded}`,
		`PUT /api/read-later-series/${encoded}`,
		`DELETE /api/read-later-series/${encoded}`,
	])
	const volumeSave = page.getByRole('button', {
		name: '巻1.zipを後で読むために保存',
	})
	await expect(volumeSave).toBeVisible()
	await volumeSave.click()
	await expect.poll(() => requests.books).toBe(1)
	await expect
		.poll(() => writes)
		.toContain(`PUT /api/read-later/${'a'.repeat(64)}`)
	expect(state.saves).toEqual([
		{ bookId: 'a'.repeat(64), savedAt: 2_000_000_001 },
	])
	await page.goto('/bookshelf')
	const later = page.getByRole('region', { name: '後で読む' })
	await expect(
		later.getByRole('button', { name: '巻1.zip、ZIP' }),
	).toBeVisible()
	await expect(
		later.getByRole('link', { name: seriesName, exact: true }),
	).toBeVisible()
})

test('series save appears before the server write finishes', async ({
	page,
}) => {
	const seriesName = '遅い シリーズ'
	const state = { saves: [] as object[], seriesSaves: [] as object[] }
	const releases: (() => void)[] = []
	await mockLibrary(
		page,
		[
			{
				id: 'a'.repeat(64),
				name: '巻1.epub',
				format: 'epub',
				size: 10,
				series: seriesName,
			},
		],
		undefined,
		[],
		state,
	)
	await page.route('**/api/read-later-series/**', async (route) => {
		if (route.request().method() === 'PUT')
			await new Promise<void>((resolve) => {
				releases.push(resolve)
			})
		await route.fallback()
	})
	const writes: string[] = []
	page.on('request', (request) => {
		if (request.method() === 'PUT' || request.method() === 'DELETE')
			writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
	})
	await page.goto(`/bookshelf/series?name=${encodeURIComponent(seriesName)}`)
	const save = page.getByRole('button', {
		name: `${seriesName}シリーズを後で読むために保存`,
		exact: true,
	})
	const remove = page.getByRole('button', {
		name: `${seriesName}シリーズの保存済みを取り消す`,
		exact: true,
	})
	await save.click()

	await expect(remove).toBeVisible()
	await expect(remove).toBeEnabled()
	await expect.poll(() => releases.length).toBe(1)
	releases[0]!()
	await expect.poll(() => state.seriesSaves.length).toBe(1)
	expect(writes).toEqual([
		`PUT /api/read-later-series/${encodeURIComponent(seriesName)}`,
	])
})

test('rapid series toggles keep the latest state and skip superseded writes', async ({
	page,
}) => {
	const seriesName = '重なる シリーズ'
	const state = { saves: [] as object[], seriesSaves: [] as object[] }
	const releases: (() => void)[] = []
	await mockLibrary(
		page,
		[
			{
				id: 'a'.repeat(64),
				name: '巻1.epub',
				format: 'epub',
				size: 10,
				series: seriesName,
			},
		],
		undefined,
		[],
		state,
	)
	await page.route('**/api/read-later-series/**', async (route) => {
		if (
			route.request().method() === 'PUT' ||
			route.request().method() === 'DELETE'
		)
			await new Promise<void>((resolve) => {
				releases.push(resolve)
			})
		await route.fallback()
	})
	const writes: string[] = []
	page.on('request', (request) => {
		if (request.method() === 'PUT' || request.method() === 'DELETE')
			writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
	})
	await page.goto(`/bookshelf/series?name=${encodeURIComponent(seriesName)}`)
	const saveName = `${seriesName}シリーズを後で読むために保存`
	const removeName = `${seriesName}シリーズの保存済みを取り消す`
	const save = page.getByRole('button', { name: saveName, exact: true })
	const remove = page.getByRole('button', { name: removeName, exact: true })

	await save.click()
	await expect.poll(() => writes.length).toBe(1)
	await remove.click()
	await save.click()
	releases[0]!()
	await expect.poll(() => writes.length).toBe(2)
	releases[1]!()

	await expect(remove).toBeVisible()
	expect(writes).toEqual([
		`PUT /api/read-later-series/${encodeURIComponent(seriesName)}`,
		`PUT /api/read-later-series/${encodeURIComponent(seriesName)}`,
	])
	expect(state.seriesSaves).toEqual([
		{ series: seriesName, savedAt: 2_000_000_000 },
	])
})

test('bookshelf renders when the position lookup fails', async ({ page }) => {
	const shelfBook = {
		id: 'e'.repeat(64),
		name: '棚の本.epub',
		format: 'epub',
		size: 10,
	}
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: [shelfBook] }),
		}),
	)
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({ status: 500, body: 'unavailable' }),
	)
	await page.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.goto('/bookshelf')
	await expect(page.getByRole('region', { name: '最近読んだ本' })).toHaveCount(
		0,
	)
	await expect(page.getByRole('region', { name: 'すべての本' })).toBeVisible()
	await expect(
		page.getByRole('region', { name: '最近アップロードされた本' }),
	).toBeVisible()
})

test('recently uploaded covers open the reader directly and close back to the shelf', async ({
	page,
}) => {
	const archive = await makeZip()
	const requests = await mockLibrary(
		page,
		[{ ...books[2], size: archive.length }],
		archive,
	)
	await page.goto('/bookshelf')
	const recent = page.getByRole('region', { name: '最近アップロードされた本' })
	const footer = page.getByRole('contentinfo', {
		name: '本棚の絞り込みと表示設定',
	})
	await recent.getByRole('button', { name: '別作品.zip、ZIP' }).click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	await expect(footer).toBeHidden()
	await expect(page.getByRole('region', { name: 'すべての本' })).toHaveCount(0)
	await expect.poll(() => requests.books).toBe(1)
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await expect(page).toHaveURL('/bookshelf')
	await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()
	await expect(footer).toBeVisible()
})

test('resume banner keeps the shelf footer pinned to the viewport', async ({
	page,
}) => {
	const shelf = Array.from({ length: 48 }, (_, index) => ({
		id: (index + 1).toString(16).padStart(64, '0'),
		name: `第${(index % 3) + 1}巻.epub`,
		format: 'epub',
		size: 10,
		series: `長いシリーズ${Math.floor(index / 3) + 1}`,
		uploadedAt: '2024-01-01T00:00:00Z',
	}))
	await page.addInitScript(() =>
		localStorage.setItem(
			'shiori.reader.last-session.v1',
			JSON.stringify({
				bookId: 'f'.repeat(64),
				name: '読みかけ.epub',
				format: 'epub',
				updatedAt: 1,
			}),
		),
	)
	await mockLibrary(page, shelf)
	for (const [width, height, query] of [
		[1280, 800, ''],
		[390, 700, ''],
		[568, 250, ''],
		[390, 320, '巻'],
	] as const) {
		await page.setViewportSize({ width, height })
		await page.goto('/bookshelf')
		await expect(page.getByRole('region', { name: '前回の続き' })).toBeVisible()
		const footer = page.getByRole('contentinfo', {
			name: '本棚の絞り込みと表示設定',
		})
		const search = footer.getByRole('searchbox')
		if (query) await search.fill(query)
		// バナーがあっても文書全体はスクロールせず、フッター全体が画面内に収まる。
		await expect(footer).toBeInViewport({ ratio: 1 })
		expect(await page.evaluate(() => window.scrollY)).toBe(0)
		const scroller = page.getByRole('main')
		// The fixed header and footer must leave room for a full touch target.
		expect(
			await scroller.evaluate((el) => el.clientHeight),
		).toBeGreaterThanOrEqual(44)
		await scroller.evaluate((element) => {
			element.scrollTop = element.scrollHeight
		})
		const backToTop = page.getByRole('button', { name: '先頭へ戻る' })
		await expect(backToTop).toBeVisible()
		await expect(backToTop).toBeInViewport({ ratio: 1 })
		if (query) {
			await footer.getByRole('button', { name: '条件をクリア' }).click()
			await expect(search).toHaveValue('')
		}
		await expect(footer).toBeInViewport({ ratio: 1 })
		expect(await page.evaluate(() => window.scrollY)).toBe(0)
	}
})

test('phone shelf footer can be hidden and restored without clearing filters', async ({
	page,
}) => {
	await mockLibrary(page, books)
	await page.setViewportSize({ width: 320, height: 700 })
	await page.goto('/bookshelf')
	const footer = page.getByRole('contentinfo', {
		name: '本棚の絞り込みと表示設定',
	})
	const scroller = page.getByRole('main')
	const search = footer.getByRole('searchbox')
	const hide = page.getByRole('button', { name: '表示設定を隠す' })
	const show = page.getByRole('button', { name: '表示設定を開く' })
	await expect(hide).toHaveAttribute('aria-expanded', 'true')
	await expect(hide).toHaveAttribute('title', '表示設定を隠す')
	await search.fill('巻')
	const expandedHeight = await scroller.evaluate(
		(element) => element.clientHeight,
	)

	await hide.click()
	await expect(footer).toBeHidden()
	await expect(show).toHaveAttribute('aria-expanded', 'false')
	await expect(show).toHaveAttribute('title', '表示設定を開く')
	await expect(show).toBeFocused()
	await expect(show).toBeInViewport({ ratio: 1 })
	expect(
		await scroller.evaluate((element) => element.clientHeight),
	).toBeGreaterThan(expandedHeight)
	const zIndexes = await page.evaluate(() => {
		const card = document.querySelector('[data-status]')!
		const toggle = document.querySelector('[aria-label="表示設定を開く"]')!
		return {
			status: Number(getComputedStyle(card, '::before').zIndex),
			toggle: Number(getComputedStyle(toggle).zIndex),
		}
	})
	expect(zIndexes.toggle).toBeGreaterThan(zIndexes.status)

	await show.click()
	await expect(search).toHaveValue('巻')
	await hide.click()
	await page.reload()
	await expect(show).toBeVisible()
	await expect(footer).toBeHidden()
	await page.setViewportSize({ width: 1280, height: 800 })
	await expect(footer).toBeVisible()
	await expect(show).toBeHidden()
})

test.describe('coarse short landscape shelf footer', () => {
	test.use({
		hasTouch: true,
		isMobile: true,
		viewport: { width: 1280, height: 740 },
	})

	test('starts hidden and can be opened and hidden again', async ({ page }) => {
		await mockLibrary(page, books)
		await page.goto('/bookshelf')
		const footer = page.getByRole('contentinfo', {
			name: '本棚の絞り込みと表示設定',
		})
		const hide = page.getByRole('button', { name: '表示設定を隠す' })
		const show = page.getByRole('button', { name: '表示設定を開く' })
		await expect(footer).toBeHidden()
		await expect(show).toBeVisible()
		await show.click()
		await expect(footer).toBeVisible()
		await expect(hide).toBeVisible()
		await hide.click()
		await expect(footer).toBeHidden()
		await expect(show).toBeVisible()
	})
})

test('shelf footer search and restore stay reachable while the catalog is pending or unavailable', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 320 })
	await mockLibrary(page, books)
	let releaseCatalog = () => {}
	const catalogReleased = new Promise<void>((resolve) => {
		releaseCatalog = resolve
	})
	await page.route('**/api/books', async (route) => {
		await catalogReleased
		await route.fulfill({ status: 503, body: 'unavailable' })
	})
	await page.goto('/bookshelf')
	await expect(page.getByText('本を確認しています…')).toBeVisible()
	const viewport = page.viewportSize()!
	const footer = page.getByRole('contentinfo', {
		name: '本棚の絞り込みと表示設定',
	})
	const search = footer.getByRole('searchbox')
	const expectFooterAtBottom = async () => {
		await expect(footer).toBeInViewport({ ratio: 1 })
		const box = await footer.boundingBox()
		expect(box!.y + box!.height).toBeCloseTo(viewport.height, 0)
	}
	await expectFooterAtBottom()
	await search.fill('巻')
	await expect(search).toHaveValue('巻')

	releaseCatalog()
	await expect(page.getByText('本は現在利用できません。')).toBeVisible()
	await expectFooterAtBottom()
	await expect(search).toHaveValue('巻')

	await page.getByRole('button', { name: '表示設定を隠す' }).click()
	await expect(footer).toBeHidden()
	const show = page.getByRole('button', { name: '表示設定を開く' })
	await expect(show).toBeInViewport({ ratio: 1 })
	const showBox = await show.boundingBox()
	expect(showBox!.x).toBeLessThan(viewport.width / 2)
	await show.click()
	await expect(search).toHaveValue('巻')
})

test('reverse keyboard navigation enters the last virtualized series shelf', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 })
	const shelf = numberedSeries(12).map((book) => ({
		...book,
		uploadedAt: undefined,
	}))
	await mockLibrary(page, shelf)
	await page.goto('/bookshelf')
	await page.getByLabel('タイトル・シリーズ・著者で検索').focus()
	await page.keyboard.press('Shift+Tab')
	await page.keyboard.press('Shift+Tab')
	await expect.poll(() => activeSeriesShelf(page)).toBe('シリーズ12')
})

test('lazy shelf rendering keeps the scroll height stable', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 })
	const shelf = numberedSeries(64).map((book, index) => ({
		...book,
		name: `第${index + 1}巻.epub`,
	}))
	await mockLibrary(page, shelf)
	await page.goto('/bookshelf')
	const scroller = page.getByRole('main')
	await expect(page.locator('[data-series-shelf="シリーズ24"]')).toHaveCount(0)
	const before = await scroller.evaluate((element) => element.scrollHeight)

	await scroller.evaluate((element) => {
		element.scrollTop = element.scrollHeight
	})
	await expect(page.getByRole('list', { name: 'シリーズ64の本' })).toBeVisible()
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollHeight))
		.toBeLessThanOrEqual(before + 2)
	expect(
		await scroller.evaluate((element) => element.scrollHeight),
	).toBeGreaterThanOrEqual(before - 2)

	// キーボード操作でも、仮想化された棚の境界を越えて次の棚へ進める。
	await scroller.evaluate((element) => {
		element.scrollTop = 0
	})
	await shelfLink(page, 'シリーズ01').focus()
	for (let step = 0; step < 40; step += 1) {
		const activeSeries = await page.evaluate(() =>
			document.activeElement instanceof HTMLAnchorElement
				? document.activeElement.textContent?.trim()
				: undefined,
		)
		if (activeSeries === 'シリーズ08') break
		await page.keyboard.press('Tab')
	}
	await expect(shelfLink(page, 'シリーズ08')).toBeFocused()
	await page.keyboard.press('Shift+Tab')
	await expect.poll(() => activeSeriesShelf(page)).toBe('シリーズ07')

	// 新しい順では同じ日付の大きなグループもチャンクごとに描画する。
	await scroller.evaluate((element) => {
		element.scrollTop = 0
	})
	await page.getByLabel('表示順').selectOption('newest')
	const all = page.getByRole('region', { name: 'すべての本' })
	await expect(all.locator('ul[aria-label="2024年1月1日の本"]')).toHaveCount(3)
	await expect(all.getByRole('button', { name: /第64巻/ })).toHaveCount(0)
	await scroller.evaluate((element) => {
		element.scrollTop = element.scrollHeight
	})
	await expect(
		all.getByRole('button', { name: '第64巻.epub、EPUB、未読', exact: true }),
	).toBeVisible()

	// チャンク境界でShift+Tabしても、直前のチャンクの本へ戻れる。
	const boundaryCard = all.getByRole('button', {
		name: '第57巻.epub、EPUB、未読',
		exact: true,
	})
	const previousSave = all.getByRole('button', {
		name: '第56巻.epubを後で読むために保存',
		exact: true,
	})
	const previousCard = all.getByRole('button', {
		name: '第56巻.epub、EPUB、未読',
		exact: true,
	})
	await boundaryCard.focus()
	await expect(previousSave).toBeAttached()
	await page.keyboard.press('Shift+Tab')
	await expect(previousSave).toBeFocused()
	await page.keyboard.press('Shift+Tab')
	await expect(previousCard).toBeFocused()

	// 仮想化しない小さい結果では、同じ日付の本は1つのリストのままにする。
	await page.getByLabel('タイトル・シリーズ・著者で検索').fill('シリーズ0')
	await expect(all.locator('ul[aria-label="2024年1月1日の本"]')).toHaveCount(1)
	await expect(coverButtons(all)).toHaveCount(9)
})

test('long shelf returns to the top with a back-to-top button at phone width', async ({
	page,
}) => {
	const shelf = Array.from({ length: 48 }, (_, index) => ({
		id: (index + 1).toString(16).padStart(64, '0'),
		name: `第${(index % 3) + 1}巻.epub`,
		format: 'epub',
		size: 10,
		series: `長いシリーズ${Math.floor(index / 3) + 1}`,
		uploadedAt: '2024-01-01T00:00:00Z',
	}))
	await mockLibrary(page, shelf)
	await page.setViewportSize({ width: 390, height: 844 })
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await page.goto('/bookshelf')
	const scroller = page.getByRole('main')
	const backToTop = page.getByRole('button', { name: '先頭へ戻る' })
	const heading = page.getByRole('heading', { name: '本棚', exact: true })
	const footer = page.getByRole('contentinfo', {
		name: '本棚の絞り込みと表示設定',
	})
	await expect(footer).toBeVisible()
	await expect(backToTop).toBeHidden()
	// Far series except the keyboard entry shelf keep their scroll space but render contents only near the viewport.
	const farShelf = page.getByRole('list', { name: '長いシリーズ15の本' })
	await expect(
		page.locator('[data-series-shelf="長いシリーズ15"]'),
	).toHaveCount(0)
	await expect(
		page.getByRole('link', { name: '長いシリーズ15', exact: true }),
	).toHaveCount(0)
	await expect(farShelf).toHaveCount(0)

	await revealSeriesShelf(page, '長いシリーズ15')
	await expect(farShelf).toBeAttached()
	await expect(backToTop).toBeVisible()
	const footerBox = await footer.boundingBox()
	const buttonBox = await backToTop.boundingBox()
	expect(footerBox).not.toBeNull()
	expect(buttonBox).not.toBeNull()
	expect(buttonBox!.y + buttonBox!.height).toBeLessThanOrEqual(footerBox!.y)

	const url = page.url()
	await backToTop.click()
	await expect
		.poll(() => scroller.evaluate((element) => element.scrollTop))
		.toBe(0)
	await expect(heading).toBeInViewport()
	await expect(backToTop).toBeHidden()
	await expect(scroller).toBeFocused()
	expect(page.url()).toBe(url)
})

const expectCenteredCard = async (page: Page, card: Locator) => {
	const cardBox = await card.boundingBox()
	const readerBox = await page
		.getByRole('main', { name: '読書ページ' })
		.boundingBox()
	expect(cardBox).not.toBeNull()
	expect(readerBox).not.toBeNull()
	expect(
		Math.abs(
			cardBox!.y + cardBox!.height / 2 - (readerBox!.y + readerBox!.height / 2),
		),
	).toBeLessThanOrEqual(1)
	expect(cardBox!.x + cardBox!.width / 2).toBeCloseTo(
		readerBox!.x + readerBox!.width / 2,
		0,
	)
	expect(cardBox!.width).toBe(360)
}

test('reads the next series volume after the last page', async ({ page }) => {
	const first = await makeZip(1)
	const second = await makeZip(2)
	const volumes = [
		{
			id: '1'.repeat(64),
			name: '01_星の旅.zip',
			format: 'zip',
			size: first.length,
			series: '星の旅',
			uploadedAt: '2024-02-01T00:00:00Z',
		},
		{
			id: '2'.repeat(64),
			name: '02_星の旅.zip',
			format: 'zip',
			size: second.length,
			series: '星の旅',
			uploadedAt: '2024-01-01T00:00:00Z',
		},
	]
	const archives = new Map([
		['1'.repeat(64), first],
		['2'.repeat(64), second],
	])
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ positions: [] }),
		}),
	)
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: volumes }),
		}),
	)
	await page.route('**/api/books/*', (route) => {
		const id = new URL(route.request().url()).pathname.split('/')[3]!
		const archive = archives.get(id)
		if (!archive) return route.fulfill({ status: 404, body: 'Not found' })
		return route.fulfill({
			status: 200,
			contentType: 'application/zip',
			body: archive,
		})
	})
	await page.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.goto('/bookshelf')
	await page
		.getByRole('region', { name: '最近アップロードされた本' })
		.getByRole('button', { name: '01_星の旅.zip、ZIP' })
		.click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	const nextCard = page.getByRole('region', { name: '次の巻', exact: true })
	await expect(nextCard).toBeVisible()
	await expectCenteredCard(page, nextCard)
	await nextCard.getByRole('button', { name: '次の巻を読む' }).click()
	await expect(page.getByRole('img', { name: '画像 1 / 2' })).toBeVisible()
	await turnPage(page, true)
	await expect(page.getByRole('img', { name: '画像 2 / 2' })).toBeVisible()
})

const mockNextVolumePair = async (
	page: Page,
	serveSecond: (route: Route, archive: Buffer) => Promise<void>,
	firstPages = 1,
) => {
	const first = await makeZip(firstPages)
	const second = await makeZip(2)
	const volumes = [
		{
			id: '1'.repeat(64),
			name: '01_星の旅.zip',
			format: 'zip',
			size: first.length,
			series: '星の旅',
			uploadedAt: '2024-02-01T00:00:00Z',
		},
		{
			id: '2'.repeat(64),
			name: '02_星の旅.zip',
			format: 'zip',
			size: second.length,
			series: '星の旅',
			uploadedAt: '2024-01-01T00:00:00Z',
		},
	]
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ positions: [] }),
		}),
	)
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: volumes }),
		}),
	)
	await page.route('**/api/books/*', (route) => {
		const id = new URL(route.request().url()).pathname.split('/')[3]
		if (id === '1'.repeat(64))
			return route.fulfill({
				status: 200,
				contentType: 'application/zip',
				body: first,
			})
		return serveSecond(route, second)
	})
	await page.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.goto('/bookshelf')
	await page
		.getByRole('region', { name: '最近アップロードされた本' })
		.getByRole('button', { name: '01_星の旅.zip、ZIP' })
		.click()
	await expect(
		page.getByRole('img', { name: `画像 1 / ${firstPages}` }),
	).toBeVisible()
}

test('a stale next-volume download does not reopen the reader', async ({
	page,
}) => {
	await mockNextVolumePair(page, async (route, archive) => {
		await new Promise((resolve) => setTimeout(resolve, 1500))
		await route.fulfill({
			status: 200,
			contentType: 'application/zip',
			body: archive,
		})
	})
	await page.getByRole('button', { name: '次の巻を読む' }).click()
	await revealReader(page)
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()
	await page.waitForTimeout(2500)
	await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()
	await expect(page.getByRole('img', { name: '画像 1 / 2' })).toHaveCount(0)
})

test('shows an error when the next volume fails to download', async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 568 })
	await mockNextVolumePair(page, (route) =>
		route.fulfill({ status: 500, body: 'unexpected book request' }),
	)
	await page.getByRole('button', { name: '次の巻を読む' }).click()
	await expect(page.getByRole('alert')).toHaveText(
		'次の巻を開けませんでした。通信状況を確認して、もう一度お試しください。',
	)
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	const card = await page
		.getByRole('region', { name: '次の巻', exact: true })
		.boundingBox()
	expect(card).not.toBeNull()
	expect(card!.x).toBeGreaterThanOrEqual(15)
	expect(card!.x + card!.width).toBeLessThanOrEqual(305)
	expect(card!.y).toBeGreaterThanOrEqual(0)
	expect(card!.y + card!.height).toBeLessThanOrEqual(568)
})

test('retries the next volume after returning from the last page mid-download', async ({
	page,
}) => {
	let markFirstRequested = () => {}
	const firstRequested = new Promise<void>((resolve) => {
		markFirstRequested = resolve
	})
	let releaseFirst = () => {}
	const firstReleased = new Promise<void>((resolve) => {
		releaseFirst = resolve
	})
	let requests = 0
	try {
		await mockNextVolumePair(
			page,
			async (route, archive) => {
				requests += 1
				if (requests > 1)
					return route.fulfill({
						status: 200,
						contentType: 'application/zip',
						body: archive,
					})
				markFirstRequested()
				await firstReleased
				await route
					.fulfill({
						status: 200,
						contentType: 'application/zip',
						body: archive,
					})
					.catch(() => undefined)
			},
			2,
		)
		await revealReader(page)
		await turnPage(page, true)
		await expect(page.getByRole('img', { name: '画像 2 / 2' })).toBeVisible()
		const nextCard = page.getByRole('region', { name: '次の巻', exact: true })
		await nextCard.getByRole('button', { name: '次の巻を読む' }).click()
		await firstRequested
		await turnPage(page, false)
		await expect(page.getByRole('img', { name: '画像 1 / 2' })).toBeVisible()
		await turnPage(page, true)
		await expect(page.getByRole('img', { name: '画像 2 / 2' })).toBeVisible()
		const retry = nextCard.getByRole('button', { name: '次の巻を読む' })
		await expect(retry).toBeEnabled()
		await retry.click()
		await expect(
			page.getByRole('heading', { name: '02_星の旅.zip', exact: true }),
		).toBeVisible()
	} finally {
		releaseFirst()
	}
})

test('shows a close card at the end when there is no next volume', async ({
	page,
}) => {
	const archive = await makeZip(1)
	const book = {
		id: '3'.repeat(64),
		name: '読み切り.zip',
		format: 'zip',
		size: archive.length,
		series: '短編集',
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ positions: [] }),
		}),
	)
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: [book] }),
		}),
	)
	await page.route('**/api/books/*', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/zip',
			body: archive,
		}),
	)
	await page.route('**/api/books/*/cover**', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.goto('/bookshelf')
	await page
		.getByRole('region', { name: '最近アップロードされた本' })
		.getByRole('button', { name: '読み切り.zip、ZIP' })
		.click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	const finishCard = page.getByRole('region', { name: 'おわり', exact: true })
	await expect(finishCard).toBeVisible()
	await expectCenteredCard(page, finishCard)
	await finishCard.getByRole('button', { name: '閉じる', exact: true }).click()
	await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()
})

test('offline saves open from the shelf without network', async ({ page }) => {
	const archive = await makeZip()
	const book = {
		id: 'f'.repeat(64),
		name: 'オフライン.zip',
		format: 'zip',
		size: archive.length,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	await mockLibrary(page, [book], archive)
	await page.goto('/bookshelf')
	const saveName = `${book.name}を後で読むために保存`
	const savedName = `${book.name}の保存済みを取り消す`
	// すべての本と最近アップロードの両方に保存ボタンが出る。
	await expect(page.getByRole('button', { name: saveName })).toHaveCount(2)
	await page.getByRole('button', { name: saveName }).first().click()
	await expect(page.getByRole('button', { name: savedName })).toHaveCount(2)
	const shelf = page.getByRole('region', { name: '後で読む' })
	await expect(shelf).toBeVisible()

	// 本棚の絞り込みは後で読むにも連動する。
	await page.getByLabel('タイトル・シリーズ・著者で検索').fill('存在しない本')
	await expect(shelf).toHaveCount(0)
	await page.getByRole('button', { name: '条件をクリア' }).click()
	await expect(shelf).toBeVisible()

	try {
		await page.context().setOffline(true)
		await page.route('**/api/books/**', (route) => route.abort())
		await shelf.getByRole('button', { name: `${book.name}、ZIP` }).click()
		await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
		await page.getByRole('button', { name: '本を閉じる' }).click()
		await expect(page.getByRole('heading', { name: '本棚' })).toBeVisible()
	} finally {
		await page.context().setOffline(false)
	}

	// 削除すると棚が消え、両方の保存ボタンが元に戻る。
	await shelf
		.getByRole('button', { name: `${book.name}を後で読むから削除` })
		.click()
	await expect(shelf).toHaveCount(0)
	await expect(page.getByRole('button', { name: saveName })).toHaveCount(2)
})

test('genre filter narrows shelves and saved books at phone width', async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 844 })
	await mockLibrary(page, [
		{
			id: 'a'.repeat(64),
			name: '漫画巻1.zip',
			format: 'zip',
			size: 10,
			uploadedAt: '2024-01-01T00:00:00Z',
			genre: 'manga',
			author: '合成 作者',
		},
		{
			id: 'b'.repeat(64),
			name: 'ラノベ巻1.epub',
			format: 'epub',
			size: 10,
			series: '混在シリーズ',
			uploadedAt: '2024-02-01T00:00:00Z',
			genre: 'light-novel',
			authors: ['北野 蓮'],
		},
		{
			id: 'c'.repeat(64),
			name: '小説巻1.epub',
			format: 'epub',
			size: 10,
			series: '混在シリーズ',
			uploadedAt: '2024-03-01T00:00:00Z',
			genre: 'novel',
			author: '南野 空',
		},
		{
			id: 'd'.repeat(64),
			name: '未分類巻1.epub',
			format: 'epub',
			size: 10,
			uploadedAt: '2024-04-01T00:00:00Z',
		},
	])
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				saves: [{ bookId: 'a'.repeat(64), savedAt: 1_767_225_600 }],
				seriesSaves: [{ series: '混在シリーズ', savedAt: 1_767_225_600 }],
			}),
		}),
	)
	await page.goto('/bookshelf')
	const footer = page.getByRole('contentinfo', {
		name: '本棚の絞り込みと表示設定',
	})
	const genre = footer.getByLabel('ジャンル', { exact: true })
	const search = footer.getByLabel('タイトル・シリーズ・著者で検索')
	const all = page.getByRole('region', { name: 'すべての本' })
	const recent = page.getByRole('region', { name: '最近アップロードされた本' })
	const saved = page.getByRole('region', { name: '後で読む' })
	const savedSeries = saved.getByRole('link', { name: '混在シリーズ' })
	await expect(savedSeries).toBeVisible()
	await expect(genre).toHaveValue('all')
	await expect(genre.locator('option')).toHaveText([
		'すべて',
		'漫画',
		'ラノベ',
		'小説',
		'実用書',
		'未分類',
	])
	await expect(coverButtons(all)).toHaveCount(4)
	await expect(coverButtons(recent)).toHaveCount(4)

	await genre.selectOption('manga')
	await expect(page.getByRole('button', { name: '条件をクリア' })).toBeVisible()
	await expect(coverButtons(all)).toHaveAccessibleName(/漫画巻1/)
	await expect(coverButtons(recent)).toHaveCount(1)
	await expect(coverButtons(saved)).toHaveAccessibleName(/漫画巻1/)
	await expect(savedSeries).toHaveCount(0)

	await search.fill('合成')
	await expect(coverButtons(all)).toHaveAccessibleName(/漫画巻1/)
	await expect(coverButtons(recent)).toHaveCount(1)
	await expect(coverButtons(saved)).toHaveAccessibleName(/漫画巻1/)
	await search.fill('')

	await genre.selectOption('unclassified')
	await expect(coverButtons(all)).toHaveAccessibleName(/未分類巻1/)
	await expect(saved).toHaveCount(0)

	await genre.selectOption('novel')
	await expect(savedSeries).toBeVisible()
	await search.fill('ラノベ')
	await expect(savedSeries).toHaveCount(0)
	await expect(all.getByText('条件に合う本はありません。')).toBeVisible()
	await search.fill('北野')
	await expect(savedSeries).toHaveCount(0)
	await search.fill('混在シリーズ 南野')
	await expect(savedSeries).toBeVisible()
	await page.getByLabel('表示順').selectOption('newest')
	await page.getByRole('button', { name: '条件をクリア' }).click()
	await expect(search).toHaveValue('')
	await expect(genre).toHaveValue('all')
	await expect(page.getByLabel('表示順')).toHaveValue('newest')
	await expect(coverButtons(all)).toHaveCount(4)
	await expect(page.getByRole('button', { name: '条件をクリア' })).toBeHidden()

	await genre.selectOption('manga')
	await page.reload()
	await expect(page.getByLabel('表示順')).toHaveValue('newest')
	await expect(genre).toHaveValue('manga')
	await genre.selectOption('all')

	const genreBox = await genre.boundingBox()
	expect(genreBox).not.toBeNull()
	expect(genreBox!.x + genreBox!.width).toBeLessThanOrEqual(320)
	await expect(genre).toBeInViewport()
	const dimensions = await page.evaluate(() => ({
		client: document.documentElement.clientWidth,
		scroll: document.documentElement.scrollWidth,
	}))
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
})

test('bulk edit changes only the ticked genre and keeps each other field', async ({
	page,
}) => {
	const shelf = [
		{ id: 'a'.repeat(64), name: '編集A.epub', format: 'epub', size: 10 },
		{
			id: 'b'.repeat(64),
			name: '編集B.epub',
			format: 'epub',
			size: 10,
			author: '星野 文',
		},
		{ id: 'c'.repeat(64), name: '編集C.zip', format: 'zip', size: 10 },
	]
	let committed = shelf
	await mockLibrary(page, shelf)
	await page.route('**/api/books', async (route) => {
		if (route.request().method() === 'GET')
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({ books: committed }),
			})
		const body = route.request().postDataJSON() as {
			ids: string[]
			changes: { genre: string }
		}
		expect(body.changes).toEqual({ genre: 'novel' })
		committed = committed.map((book) =>
			body.ids.includes(book.id)
				? { ...book, genre: body.changes.genre }
				: book,
		)
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: committed }),
		})
	})
	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto('/bookshelf')
	const nav = page.getByRole('navigation', { name: 'メインナビゲーション' })
	const headerActions = [
		nav.getByRole('link', { name: '履歴', exact: true }),
		nav.getByRole('button', { name: 'ファイルを開く', exact: true }),
		nav.getByRole('button', { name: '書籍情報を編集', exact: true }),
		nav.getByRole('link', { name: '設定', exact: true }),
	]
	const headerTops = new Set<number>()
	for (const action of headerActions) {
		await expect(action).toBeInViewport({ ratio: 1 })
		await expect(action).toHaveText('')
		await expect(action.locator('svg')).toBeVisible()
		const box = await action.boundingBox()
		expect(box).not.toBeNull()
		expect(box!.width).toBe(44)
		expect(box!.height).toBe(44)
		headerTops.add(Math.round(box!.y))
	}
	expect(headerTops.size).toBe(1)
	await page.getByRole('button', { name: '書籍情報を編集' }).click()
	const dialog = page.getByRole('dialog', { name: '書籍情報を編集' })
	await dialog.getByRole('checkbox', { name: '編集B.epub' }).check()
	await expect(
		dialog.getByRole('textbox', { name: '著者（1行に1名）' }),
	).toHaveValue('星野 文')
	await dialog.getByRole('checkbox', { name: '編集B.epub' }).uncheck()
	await dialog.getByRole('checkbox', { name: '編集A.epub' }).check()
	await dialog.getByRole('checkbox', { name: '編集C.zip' }).check()
	await expect(dialog.getByText('2 冊を選択中')).toBeVisible()
	await dialog
		.getByRole('checkbox', { name: 'ジャンル（空欄で未分類）を変更する' })
		.check()
	const genre = dialog.getByRole('combobox', {
		name: 'ジャンル（空欄で未分類）',
	})
	await genre.selectOption({ label: '小説' })
	const search = dialog.getByRole('searchbox', { name: '検索' })
	await search.fill('編集A')
	await search.press('Enter')
	await expect(dialog.getByText('2 冊を選択中')).toBeVisible()
	await dialog.getByRole('button', { name: '変更を保存', exact: true }).click({
		timeout: 3_000,
	})
	await expect(dialog.getByText('0 冊を選択中')).toBeVisible()
	await page.reload()
	await page
		.getByRole('combobox', { name: 'ジャンル', exact: true })
		.selectOption('novel')
	await expect(
		page.getByRole('button', { name: '編集A.epub、EPUB' }),
	).toBeVisible()
	await expect(
		page.getByRole('button', { name: '編集C.zip、ZIP' }),
	).toBeVisible()
	await expect(
		page.getByRole('button', { name: '編集B.epub、EPUB' }),
	).toBeHidden()
	const dimensions = await page.evaluate(() => ({
		client: document.documentElement.clientWidth,
		scroll: document.documentElement.scrollWidth,
	}))
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
})

test('losing catalog access during an edit keeps the saved volumes and asks to log in', async ({
	page,
}) => {
	await mockLibrary(page, books)
	await page.goto('/bookshelf/series?name=星の旅')
	const volume = page.getByRole('button', {
		name: /^巻2\.epub、EPUB(、(?:未読|途中|完了))?$/,
	})
	await expect(volume).toBeVisible()
	await page.route('**/api/books', (route) =>
		route.fulfill({ status: 403, body: '' }),
	)
	await page.getByRole('button', { name: 'シリーズ名を変更' }).click()
	await page.getByRole('textbox', { name: '新しいシリーズ名' }).fill('別名')
	await page.getByRole('button', { name: 'シリーズ名を保存' }).click()
	await expect(page.getByText('ログインが切れています。')).toBeVisible()
	await expect(volume).toBeVisible()
})

test('renaming a series moves the page to the new name and keeps the return origin', async ({
	page,
}) => {
	const shelf = [
		{
			id: 'a'.repeat(64),
			name: '改名1.zip',
			format: 'zip',
			size: 10,
			series: '旧シリーズ',
		},
	]
	let committed = shelf
	const saves = {
		saves: [],
		seriesSaves: [{ series: '旧シリーズ', savedAt: 100 }],
	}
	await mockLibrary(page, shelf, undefined, [], saves)
	await page.route('**/api/books', async (route) => {
		if (route.request().method() === 'GET')
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({ books: committed }),
			})
		committed = committed.map((book) => ({ ...book, series: '新シリーズ' }))
		saves.seriesSaves = [{ series: '新シリーズ', savedAt: 100 }]
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: committed }),
		})
	})
	await page.goto(
		'/bookshelf/series?name=%E6%97%A7%E3%82%B7%E3%83%AA%E3%83%BC%E3%82%BA&from=%2Fbookshelf',
	)
	const rename = page.getByRole('button', { name: 'シリーズ名を変更' })
	await expect(rename).toHaveText('')
	await expect(rename.locator('svg')).toBeVisible()
	const renameBox = await rename.boundingBox()
	expect(renameBox).not.toBeNull()
	expect(renameBox!.width).toBe(36)
	expect(renameBox!.height).toBe(36)
	const saveBox = await page
		.getByRole('button', {
			name: '旧シリーズシリーズの保存済みを取り消す',
		})
		.boundingBox()
	expect(saveBox).not.toBeNull()
	expect(Math.round(renameBox!.y)).toBe(Math.round(saveBox!.y))
	// The generic library button rule must not square off the round icon button.
	const renameStyle = await rename.evaluate((element) => {
		const style = getComputedStyle(element)
		return {
			radius: style.borderTopLeftRadius,
			padding: style.paddingLeft,
			border: style.borderTopColor,
		}
	})
	expect(renameStyle).toEqual({
		radius: '50%',
		padding: '0px',
		border: await rename.evaluate((element) => getComputedStyle(element).color),
	})
	const dimensions = await page.evaluate(() => ({
		client: document.documentElement.clientWidth,
		scroll: document.documentElement.scrollWidth,
	}))
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
	await rename.click()
	await page
		.getByRole('textbox', { name: '新しいシリーズ名' })
		.fill('新シリーズ')
	await page.getByRole('button', { name: 'シリーズ名を保存' }).click()
	await expect(
		page.getByRole('heading', { level: 1, name: '新シリーズ', exact: true }),
	).toBeVisible()
	await expect(
		page.getByRole('button', {
			name: '新シリーズシリーズの保存済みを取り消す',
		}),
	).toBeVisible()
	const url = new URL(page.url())
	expect(url.pathname).toBe('/bookshelf/series')
	expect(url.searchParams.get('name')).toBe('新シリーズ')
	expect(url.searchParams.get('from')).toBe('/bookshelf')
	// The moved volume must still be listed under the new name, not a stale page list.
	await expect(
		page.getByRole('button', { name: '改名1.zip、ZIP、未読', exact: true }),
	).toBeVisible()
})
