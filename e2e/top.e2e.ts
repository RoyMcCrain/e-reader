import { expect, test } from '@playwright/test'
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'

const books = Array.from({ length: 12 }, (_, index) => ({
	id: index.toString(16).padStart(64, '0'),
	name: `B${index}.epub`,
	format: 'epub',
	size: 10,
	series: `S${index}`,
	uploadedAt: `2024-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
}))

const deferred = () => {
	let release!: () => void
	const promise = new Promise<void>((resolve) => {
		release = resolve
	})
	return { promise, release }
}

const mockBooks = async (
	page: import('@playwright/test').Page,
	list: object[],
) => {
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: list }),
		}),
	)
	await page.route('**/api/books/*/cover', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
}

test('top previews at most ten new books', async ({ page }) => {
	await mockBooks(page, books)
	await page.route('**/api/reading-status', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				statuses: [
					{ bookId: books[11]!.id, status: 'finished' },
					{ bookId: books[10]!.id, status: 'reading' },
				],
			}),
		}),
	)
	await page.goto('/')
	await expect(page.getByRole('heading', { name: /物語の中へ/ })).toBeVisible()
	const openBookshelf = page.getByRole('link', { name: '本棚を開く' })
	await expect(openBookshelf).toHaveAttribute('href', '/bookshelf')
	const openBookshelfBox = await openBookshelf.boundingBox()
	expect(openBookshelfBox).not.toBeNull()
	expect(openBookshelfBox!.height).toBeGreaterThanOrEqual(24)
	await expect(
		page.getByRole('link', { name: '本棚', exact: true }),
	).toHaveAttribute('href', '/bookshelf')
	await expect(
		page.getByRole('link', { name: '履歴', exact: true }),
	).toHaveAttribute('href', '/history')
	await expect(page.getByRole('link', { name: '最近読んだ本' })).toHaveCount(0)
	await expect(page.getByRole('region', { name: 'シリーズ' })).toHaveCount(0)
	const recent = page.getByRole('region', { name: '新しい本' })
	const showAll = recent.getByRole('link', { name: 'すべて見る' })
	const showAllBox = await showAll.boundingBox()
	expect(showAllBox).not.toBeNull()
	expect(showAllBox!.height).toBeGreaterThanOrEqual(24)
	await expect(recent.getByRole('link', { name: /B11\.epub/ })).toBeVisible()
	await expect(recent.getByRole('link', { name: /B2\.epub/ })).toBeVisible()
	await expect(
		recent.getByRole('link', { name: 'B11.epub、EPUB、完了' }),
	).toBeVisible()
	await expect(
		recent.getByRole('link', { name: 'B10.epub、EPUB、途中' }),
	).toBeVisible()
	await expect(
		recent.getByRole('link', { name: 'B2.epub、EPUB、未読' }),
	).toBeVisible()
	await expect(recent.getByRole('link', { name: /B1\.epub/ })).toHaveCount(0)
	await expect(recent.getByRole('link', { name: /B0\.epub/ })).toHaveCount(0)
	const random = page.getByRole('region', { name: 'ランダムピックアップ' })
	await expect(random.getByRole('link')).toHaveCount(10)
	await expect(
		random.getByRole('link', { name: /、(?:未読|途中|完了)$/ }),
	).toHaveCount(10)
	await expect(random.getByText('最大10', { exact: true })).toBeVisible()
	const cards = random.locator('li')
	await expect(cards).toHaveCount(10)
	for (const card of await cards.all()) {
		await expect(
			card.getByRole('button', { name: /を後で読むために保存$/ }),
		).toHaveCount(1)
	}
	await page.setViewportSize({ width: 320, height: 844 })
	const firstCard = cards.first()
	const cardBox = (await firstCard.boundingBox())!
	const saveBox = (await firstCard.getByRole('button').boundingBox())!
	expect(saveBox.x).toBeGreaterThanOrEqual(cardBox.x)
	expect(saveBox.x + saveBox.width).toBeLessThanOrEqual(
		Math.min(cardBox.x + cardBox.width, 320),
	)
})

test('top keeps preview sections in the skeleton until recency settles', async ({
	page,
}) => {
	const positions = deferred()
	await page.addInitScript(() => {
		const state = globalThis as typeof globalThis & { layoutShiftScore: number }
		state.layoutShiftScore = 0
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				const shift = entry as PerformanceEntry & {
					hadRecentInput: boolean
					value: number
				}
				if (!shift.hadRecentInput) state.layoutShiftScore += shift.value
			}
		}).observe({ type: 'layout-shift', buffered: true })
	})
	await mockBooks(page, books)
	await page.route('**/api/reading-positions', async (route) => {
		await positions.promise
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ positions: [] }),
		})
	})
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ saves: [], seriesSaves: [] }),
		}),
	)

	await page.goto('/')

	await expect(page.getByText('本を確認しています…')).toBeAttached()
	await expect(page.getByRole('region', { name: '新しい本' })).toHaveCount(0)
	await expect(
		page.getByRole('region', { name: 'ランダムピックアップ' }),
	).toHaveCount(0)

	await page.evaluate(() => {
		;(
			globalThis as typeof globalThis & { layoutShiftScore: number }
		).layoutShiftScore = 0
	})
	positions.release()

	await expect(page.getByRole('region', { name: '新しい本' })).toBeVisible()
	await expect(
		page.getByRole('region', { name: 'ランダムピックアップ' }),
	).toBeVisible()
	await expect(page.getByText('本を確認しています…')).toHaveCount(0)
	await page.waitForTimeout(500)
	expect(
		await page.evaluate(
			() =>
				(globalThis as typeof globalThis & { layoutShiftScore: number })
					.layoutShiftScore,
		),
	).toBe(0)
})

test('top shows saved sections at once on a later visit while the server is slow', async ({
	page,
}) => {
	const series = 'S1'
	const read = books[0]!
	await mockBooks(page, books)
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				saves: [],
				seriesSaves: [{ series, savedAt: 1_800_000_000 }],
			}),
		}),
	)
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				positions: [{ bookId: read.id, updatedAt: 1_800_000_000 }],
			}),
		}),
	)
	await page.goto('/')
	await expect(page.getByRole('heading', { name: '後で読む' })).toBeVisible()
	await expect(page.getByRole('link', { name: series })).toBeVisible()
	await expect(
		page.getByRole('heading', { name: '最近読んだ本' }),
	).toBeVisible()
	await expect
		.poll(() =>
			page.evaluate(() =>
				Boolean(
					localStorage.getItem('shiori.library.read-later.v1') &&
					localStorage.getItem('shiori.library.recency.v1'),
				),
			),
		)
		.toBe(true)
	await page.unroute('**/api/read-later')
	await page.unroute('**/api/reading-positions')
	await page.route('**/api/read-later', () => new Promise(() => {}))
	await page.route('**/api/reading-positions', () => new Promise(() => {}))
	await page.reload()
	await expect(
		page.getByRole('region', { name: '後で読む' }).getByRole('link', {
			name: series,
		}),
	).toBeVisible()
	// The read book belongs to series S0, which is what its recent card shows.
	await expect(
		page
			.getByRole('region', { name: '最近読んだ本' })
			.getByText('S0', { exact: true }),
	).toBeVisible()
	await expect(page.getByText('本を確認しています…')).toHaveCount(0)
})

test('top shows the saved series and recent books when the server is unreachable', async ({
	page,
}) => {
	const series = 'S1'
	const read = books[0]!
	let offline = false
	await page.route('**/api/books', (route) =>
		offline
			? route.abort('internetdisconnected')
			: route.fulfill({
					status: 200,
					contentType: 'application/json',
					body: JSON.stringify({ books }),
				}),
	)
	await page.route('**/api/read-later', (route) =>
		offline
			? route.abort('internetdisconnected')
			: route.fulfill({
					status: 200,
					contentType: 'application/json',
					body: JSON.stringify({
						saves: [],
						seriesSaves: [{ series, savedAt: 1_800_000_000 }],
					}),
				}),
	)
	await page.route('**/api/reading-positions', (route) =>
		offline
			? route.abort('internetdisconnected')
			: route.fulfill({
					status: 200,
					contentType: 'application/json',
					body: JSON.stringify({
						positions: [{ bookId: read.id, updatedAt: 1_800_000_000 }],
					}),
				}),
	)
	await page.route('**/api/books/*/cover', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	let settle = 0
	await expect(async () => {
		offline = false
		await page.goto('/')
		await expect(page.getByRole('heading', { name: '後で読む' })).toBeVisible()
		await expect(
			page.getByRole('heading', { name: '最近読んだ本' }),
		).toBeVisible()
		await page.waitForTimeout(settle)
		settle += 1000
		offline = true
		await page.reload()
		// The notice appears once the refresh has failed; the saved items must outlast it.
		await expect(
			page.getByText('最新の一覧を確認できませんでした。'),
		).toBeVisible()
		await expect(
			page.getByRole('region', { name: '後で読む' }).getByRole('link', {
				name: series,
			}),
		).toBeVisible()
		await expect(
			page
				.getByRole('region', { name: '最近読んだ本' })
				.getByText('S0', { exact: true }),
		).toBeVisible()
	}).toPass({ timeout: 30_000 })
})

test('top rerolls the random pickup on demand', async ({ page }) => {
	// Fixed random values make the picks predictable: value % pool size is the splice index.
	await page.addInitScript(() => {
		const state = globalThis as typeof globalThis & { randomValue: number }
		state.randomValue = 0
		const original = crypto.getRandomValues.bind(crypto)
		crypto.getRandomValues = (array) => {
			if (!(array instanceof Uint32Array)) return original(array)
			array.fill(state.randomValue)
			return array
		}
	})
	await mockBooks(page, books)
	await page.goto('/')
	const random = page.getByRole('region', { name: 'ランダムピックアップ' })
	await expect(random.getByRole('link', { name: /B1\.epub/ })).toBeVisible()
	await expect(random.getByRole('link', { name: /B11\.epub/ })).toHaveCount(0)

	await page.evaluate(() => {
		;(globalThis as typeof globalThis & { randomValue: number }).randomValue =
			11
	})
	await random.getByRole('button', { name: '再生成' }).click()

	await expect(random.getByRole('link', { name: /B11\.epub/ })).toBeVisible()
	await expect(random.getByRole('link', { name: /B1\.epub/ })).toHaveCount(0)
	await expect(random.getByRole('link')).toHaveCount(10)
})

test('settings are available from the shared header on the top page', async ({
	page,
}) => {
	await mockBooks(page, books)
	await page.goto('/')
	await expect(
		page.getByRole('heading', { name: 'ランダムピックアップ' }),
	).toBeVisible()
	await expect(
		page.getByRole('link', { name: '設定', exact: true }),
	).toBeVisible()
	await expect(page.getByText('本は読書時に取得します。')).toHaveCount(0)
	await expect(page.getByText(/操作：画面の左右端をタップ/)).toHaveCount(0)

	await page.getByRole('link', { name: '設定', exact: true }).click()
	await expect(page.getByRole('heading', { name: '表示' })).toBeVisible()
})

test('the top header scrolls away with the page', async ({ page }) => {
	await page.setViewportSize({ width: 800, height: 500 })
	await mockBooks(page, books)
	await page.goto('/')
	const header = page.getByRole('banner')
	await expect(header).toBeVisible()
	const before = (await header.boundingBox())!
	const scrollTop = await page.getByRole('main').evaluate((element) => {
		const scroller = element.parentElement?.parentElement
		if (!scroller) throw new Error('The top page scroller is missing')
		scroller.scrollTop = 80
		return scroller.scrollTop
	})
	expect(scrollTop).toBeGreaterThan(0)
	const after = (await header.boundingBox())!
	expect(after.y).toBeLessThan(before.y)
})

test('top hides the shared header while a local book is open', async ({
	page,
}) => {
	const pixel = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII=',
		'base64',
	)
	const writer = new ZipWriter(new BlobWriter())
	await writer.add('page.png', new Uint8ArrayReader(pixel))
	const archive = Buffer.from(await (await writer.close()).arrayBuffer())
	await mockBooks(page, [])
	await page.goto('/')
	const settings = page.getByRole('link', { name: '設定', exact: true })
	await expect(settings).toBeVisible()
	await page.locator('input[type=file]').setInputFiles({
		name: 'comic.zip',
		mimeType: 'application/zip',
		buffer: archive,
	})
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	await expect(settings).toBeHidden()
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await expect(settings).toBeVisible()
})

test('top shows recently read books in recency order capped at ten', async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await page.setViewportSize({ width: 1280, height: 900 })
	await mockBooks(page, books)
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				positions: books.map((book, i) => ({
					bookId: book.id,
					updatedAt: (i + 1) * 100,
				})),
			}),
		}),
	)
	await page.goto('/')
	const recent = page.getByRole('region', { name: '最近読んだ本' })
	await expect(recent).toBeVisible()
	await expect(recent.locator('li')).toHaveCount(10)
	await expect(recent.locator('li').first()).toContainText('S11')
	const next = recent.getByRole('button', { name: '最近読んだ本を次へ' })
	const s2 = recent.getByText('S2', { exact: true })
	await expect(s2).not.toBeInViewport()
	await next.click()
	await next.click()
	await expect(s2).toBeInViewport()
	await expect(recent.getByText('S1', { exact: true })).toHaveCount(0)
	await expect(recent.getByText('S0', { exact: true })).toHaveCount(0)
	await expect(
		recent.getByRole('link', { name: 'すべて見る' }),
	).toHaveAttribute('href', '/history')
	await recent.locator('li').first().getByRole('link').first().click()
	await expect(page.getByRole('heading', { name: /S11/ })).toBeVisible()
	await page.getByRole('link', { name: '戻る' }).click()
	expect(new URL(page.url()).pathname).toBe('/')
	await expect(page.getByRole('heading', { name: /物語の中へ/ })).toBeVisible()
})

test('top recovers from a failed book fetch after retry', async ({ page }) => {
	// 初回取得は必ず失敗させ、再試行の直前で成功に切り替える。
	// fetch の到達回数に依存させると、リトライ前の再取得タイミングで結果が変わる。
	let failBooks = true
	await page.route('**/api/books', (route) => {
		if (failBooks) return route.fulfill({ status: 503, body: 'unavailable' })
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: books.slice(0, 1) }),
		})
	})
	await page.route('**/api/books/*/cover', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.goto('/')
	await expect(page.getByText('本は現在利用できません。')).toBeVisible()
	failBooks = false
	await page.getByRole('button', { name: '再試行' }).click()
	await expect(page.getByRole('region', { name: '新しい本' })).toBeVisible()
	await expect(page.getByText('本は現在利用できません。')).toHaveCount(0)
})

test('top renders when reading the mock flag throws a SecurityError', async ({
	page,
}) => {
	await page.addInitScript(() => {
		const getItem = localStorage.getItem.bind(localStorage)
		Storage.prototype.getItem = (key: string) => {
			if (key === 'shiori-mock')
				throw new DOMException('blocked', 'SecurityError')
			return getItem(key)
		}
	})
	await mockBooks(page, books)
	await page.goto('/')
	await expect(page.getByRole('heading', { name: /物語の中へ/ })).toBeVisible()
	await expect(page.getByText('モックを準備しています…')).toHaveCount(0)
})

test('top opens a saved book offline from the later-read section', async ({
	page,
}) => {
	const pixel = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII=',
		'base64',
	)
	const writer = new ZipWriter(new BlobWriter())
	await writer.add('page.png', new Uint8ArrayReader(pixel))
	const archive = Buffer.from(await (await writer.close()).arrayBuffer())
	const saved = {
		id: 'e'.repeat(64),
		name: 'オフライン.zip',
		format: 'zip',
		size: archive.length,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	const remote = new Map<string, number>()
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: [saved] }),
		}),
	)
	await page.route('**/api/books/*', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/zip',
			body: archive,
		}),
	)
	await page.route('**/api/books/*/cover', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				saves: [...remote].map(([bookId, savedAt]) => ({ bookId, savedAt })),
			}),
		}),
	)
	await page.route(`**/api/read-later/${saved.id}`, (route) => {
		remote.set(saved.id, Math.floor(Date.now() / 1000))
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	await page.goto('/')
	const random = page.getByRole('region', { name: 'ランダムピックアップ' })
	await random
		.getByRole('button', { name: `${saved.name}を後で読むために保存` })
		.click()
	await expect(
		random.getByRole('button', { name: `${saved.name}の保存済みを取り消す` }),
	).toBeVisible()
	expect(new URL(page.url()).pathname).toBe('/')
	expect(remote.has(saved.id)).toBe(true)

	const offline = page.getByRole('region', { name: '後で読む' })
	const openSaved = offline.getByRole('button', { name: `${saved.name}、ZIP` })
	await openSaved.click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await expect(offline).toBeVisible()

	try {
		await page.context().setOffline(true)
		await page.route('**/api/books/**', (route) => route.abort())
		await openSaved.click()
		await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	} finally {
		await page.context().setOffline(false)
	}
})

test('covers of books saved on the device carry a device underline', async ({
	page,
}) => {
	const saved = {
		id: 'c'.repeat(64),
		name: '端末保存.epub',
		format: 'epub',
		size: 10,
		series: '端末保存シリーズ',
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	const other = {
		id: 'b'.repeat(64),
		name: '未保存.epub',
		format: 'epub',
		size: 10,
		series: '未保存シリーズ',
		uploadedAt: '2024-01-02T00:00:00Z',
	}
	let isSaved = true
	await page.addInitScript(async (book) => {
		const request = indexedDB.open('reader-offline-books', 1)
		request.onupgradeneeded = () =>
			request.result.createObjectStore('books', { keyPath: 'bookId' })
		await new Promise<void>((resolve, reject) => {
			request.onsuccess = () => resolve()
			request.onerror = () => reject(request.error)
		})
		const db = request.result
		const transaction = db.transaction('books', 'readwrite')
		transaction.objectStore('books').put({
			bookId: book.id,
			name: book.name,
			format: book.format,
			size: book.size,
			blob: new Blob(['offline']),
			savedAt: Date.now(),
		})
		db.close()
	}, saved)
	await mockBooks(page, [saved, other])
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				saves: isSaved ? [{ bookId: saved.id, savedAt: 1_900_000_000 }] : [],
			}),
		}),
	)
	await page.route('**/api/reading-status', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				statuses: [{ bookId: saved.id, status: 'finished' }],
			}),
		}),
	)
	await page.route(`**/api/read-later/${saved.id}`, (route) => {
		if (route.request().method() === 'DELETE') isSaved = false
		return route.fulfill({ status: 200, body: '{}' })
	})
	await page.goto('/')

	const newBooks = page.getByRole('region', { name: '新しい本' })
	const savedCard = newBooks.getByRole('link', {
		name: `${saved.name}、EPUB、完了`,
	})
	const otherCard = newBooks.getByRole('link', {
		name: `${other.name}、EPUB、未読`,
	})
	const underlineStyle = (card: typeof savedCard) =>
		card.locator('[data-on-device="true"]').evaluate((element) => {
			const style = getComputedStyle(element, '::after')
			return { background: style.backgroundColor, height: style.height }
		})
	await expect(savedCard).toHaveAccessibleDescription('端末に保存済み')
	await expect(savedCard.locator('[data-on-device="true"]')).toHaveCount(1)
	expect(await underlineStyle(savedCard)).toEqual({
		background: 'rgb(181, 101, 42)',
		height: '4px',
	})
	await expect(otherCard).not.toHaveAttribute('aria-describedby', /.+/u)
	await expect(otherCard.locator('[data-on-device="true"]')).toHaveCount(0)

	const laterRead = page.getByRole('region', { name: '後で読む' })
	const savedLater = laterRead.getByRole('button', {
		name: `${saved.name}、EPUB、完了`,
	})
	await expect(savedLater).toHaveAccessibleDescription('端末に保存済み')
	await expect(savedLater.locator('[data-on-device="true"]')).toHaveCount(1)
	await laterRead
		.getByRole('button', { name: `${saved.name}を後で読むから削除` })
		.click()
	// The card stays; only the underline and its description go away.
	await expect(savedCard).toBeVisible()
	await expect(savedCard.locator('[data-on-device="true"]')).toHaveCount(0)
	await expect(savedCard).not.toHaveAttribute('aria-describedby', /.+/u)
})

test('top removes a later-read book from the server and the device', async ({
	page,
}) => {
	const archive = Buffer.from(
		await (await new ZipWriter(new BlobWriter()).close()).arrayBuffer(),
	)
	const saved = {
		id: 'd'.repeat(64),
		name: 'TOP削除.zip',
		format: 'zip',
		size: archive.length,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	const remote = new Map<string, number>()
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: [saved] }),
		}),
	)
	await page.route('**/api/books/*/cover', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.route('**/api/books/*', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/zip',
			body: archive,
		}),
	)
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				saves: [...remote].map(([bookId, savedAt]) => ({ bookId, savedAt })),
			}),
		}),
	)
	await page.route(`**/api/read-later/${saved.id}`, (route) => {
		if (route.request().method() === 'DELETE') remote.delete(saved.id)
		else remote.set(saved.id, Math.floor(Date.now() / 1000))
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	await page.goto('/bookshelf')
	await page
		.getByRole('button', { name: `${saved.name}を後で読むために保存` })
		.first()
		.click()
	await expect(
		page
			.getByRole('button', { name: `${saved.name}の保存済みを取り消す` })
			.first(),
	).toBeVisible()
	expect(remote.has(saved.id)).toBe(true)

	await page.goto('/')
	const offline = page.getByRole('region', { name: '後で読む' })
	await expect(
		offline.getByRole('button', { name: `${saved.name}、ZIP` }),
	).toBeVisible()
	const random = page.getByRole('region', { name: 'ランダムピックアップ' })
	await expect(
		random.getByRole('button', { name: `${saved.name}の保存済みを取り消す` }),
	).toBeVisible()
	await offline
		.getByRole('button', { name: `${saved.name}を後で読むから削除` })
		.click()
	await expect(offline).toHaveCount(0)
	expect(remote.has(saved.id)).toBe(false)
	await expect(
		random.getByRole('button', { name: `${saved.name}を後で読むために保存` }),
	).toBeVisible()

	await page.goto('/bookshelf')
	await expect(page.getByRole('region', { name: '後で読む' })).toHaveCount(0)
})

test('top shows and removes a later-read series without removing a saved book', async ({
	page,
}) => {
	const seriesName = '後で/読む シリーズ'
	const volume = {
		id: '1'.repeat(64),
		name: 'シリーズ1.epub',
		format: 'epub',
		size: 10,
		series: seriesName,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	const savedBook = {
		id: '2'.repeat(64),
		name: '個別保存.epub',
		format: 'epub',
		size: 10,
		uploadedAt: '2024-01-02T00:00:00Z',
	}
	const state = {
		saves: [{ bookId: savedBook.id, savedAt: 1_900_000_000 }],
		seriesSaves: [{ series: seriesName, savedAt: 2_000_000_000 }],
	}
	let failSeriesDelete = true
	await mockBooks(page, [volume, savedBook])
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(state),
		}),
	)
	await page.route('**/api/read-later-series/**', (route) => {
		if (failSeriesDelete)
			return route.fulfill({ status: 503, body: 'unavailable' })
		const name = decodeURIComponent(
			new URL(route.request().url()).pathname.split('/').at(-1)!,
		)
		state.seriesSaves = state.seriesSaves.filter(
			(entry) => entry.series !== name,
		)
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	await page.goto('/')

	const offline = page.getByRole('region', { name: '後で読む' })
	await expect(offline.getByText('2件', { exact: true })).toBeVisible()
	const seriesLink = offline.getByRole('link', {
		name: seriesName,
		exact: true,
	})
	await expect(seriesLink).toBeVisible()
	const seriesHref = new URL(
		(await seriesLink.getAttribute('href'))!,
		page.url(),
	)
	expect(seriesHref.pathname).toBe('/bookshelf/series')
	expect(seriesHref.searchParams.get('name')).toBe(seriesName)
	expect(seriesHref.searchParams.get('from')).toBe('/')
	await expect(
		offline.getByRole('button', { name: `${savedBook.name}、EPUB` }),
	).toBeVisible()

	await offline
		.getByRole('button', { name: `${seriesName}シリーズを後で読むから削除` })
		.click()
	await expect(page.getByRole('alert')).toHaveText(
		'シリーズを後で読むから削除できませんでした。通信状況を確認して、もう一度お試しください。',
	)
	await expect(seriesLink).toBeVisible()

	failSeriesDelete = false
	await offline
		.getByRole('button', { name: `${seriesName}シリーズを後で読むから削除` })
		.click()
	await expect(seriesLink).toHaveCount(0)
	await expect(offline.getByText('1件', { exact: true })).toBeVisible()
	await expect(
		offline.getByRole('button', { name: `${savedBook.name}、EPUB` }),
	).toBeVisible()
	expect(state.saves).toEqual([
		{ bookId: savedBook.id, savedAt: 1_900_000_000 },
	])
})

test('top series removal appears before the server write finishes', async ({
	page,
}) => {
	const series = ['A シリーズ', 'B シリーズ']
	const shelf = series.map((name, index) => ({
		id: String(index + 1).repeat(64),
		name: `${name}1.epub`,
		format: 'epub',
		size: 10,
		series: name,
	}))
	const state = {
		saves: [] as object[],
		seriesSaves: series.map((name, index) => ({
			series: name,
			savedAt: 2_000_000_000 - index,
		})),
	}
	let release = () => {}
	const released = new Promise<void>((resolve) => {
		release = resolve
	})
	await mockBooks(page, shelf)
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(state),
		}),
	)
	await page.route('**/api/read-later-series/**', async (route) => {
		await released
		state.seriesSaves = state.seriesSaves.slice(1)
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	await page.goto('/')
	const offline = page.getByRole('region', { name: '後で読む' })
	const [first, second] = series.map((name) =>
		offline.getByRole('button', { name: `${name}シリーズを後で読むから削除` }),
	)
	await first!.click()
	await expect(first!).toHaveCount(0)
	await expect(
		offline.getByRole('link', { name: series[0], exact: true }),
	).toHaveCount(0)
	await expect(second!).toBeEnabled()
	release()
	await expect
		.poll(() => state.seriesSaves.map((entry) => entry.series))
		.toEqual([series[1]])
	await expect(second!).toBeEnabled()
})

test('top labels a saved series card when no current volume has a cover', async ({
	page,
}) => {
	const seriesName = '表紙なし シリーズ'
	const volume = {
		id: '7'.repeat(64),
		name: '表紙なし.epub',
		format: 'epub',
		size: 10,
		series: seriesName,
	}
	await mockBooks(page, [volume])
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				saves: [],
				seriesSaves: [{ series: seriesName, savedAt: 2_000_000_000 }],
			}),
		}),
	)
	await page.goto('/')
	const card = page
		.getByRole('region', { name: '後で読む' })
		.getByRole('link', { name: seriesName, exact: true })
	await expect(card).toHaveText(new RegExp(seriesName))
	await expect(card.locator('img')).toHaveCount(1)
})

test('top keeps the book and shows an error when server deletion fails', async ({
	page,
}) => {
	const archive = Buffer.from(
		await (await new ZipWriter(new BlobWriter()).close()).arrayBuffer(),
	)
	const saved = {
		id: 'e'.repeat(64),
		name: 'TOP削除失敗.zip',
		format: 'zip',
		size: archive.length,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	const remote = new Map<string, number>()
	await page.route('**/api/books', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: [saved] }),
		}),
	)
	await page.route('**/api/books/*/cover', (route) =>
		route.fulfill({ status: 404, body: 'Not found' }),
	)
	await page.route('**/api/books/*', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/zip',
			body: archive,
		}),
	)
	await page.route('**/api/read-later', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				saves: [...remote].map(([bookId, savedAt]) => ({ bookId, savedAt })),
			}),
		}),
	)
	await page.route(`**/api/read-later/${saved.id}`, (route) => {
		if (route.request().method() === 'DELETE')
			return route.fulfill({ status: 500, body: 'unavailable' })
		remote.set(saved.id, Math.floor(Date.now() / 1000))
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	await page.goto('/bookshelf')
	await page
		.getByRole('button', { name: `${saved.name}を後で読むために保存` })
		.first()
		.click()
	await expect(
		page
			.getByRole('button', { name: `${saved.name}の保存済みを取り消す` })
			.first(),
	).toBeVisible()

	await page.goto('/')
	const offline = page.getByRole('region', { name: '後で読む' })
	await offline
		.getByRole('button', { name: `${saved.name}を後で読むから削除` })
		.click()
	await expect(page.getByRole('alert')).toHaveText(
		'後で読むの削除に失敗しました。通信状況を確認して、もう一度お試しください。',
	)
	await expect(
		offline.getByRole('button', { name: `${saved.name}、ZIP` }),
	).toBeVisible()
})

test('top unlocks a random pickup save when the reload read never responds', async ({
	page,
}) => {
	const saved = {
		id: 'f'.repeat(64),
		name: 'TOP読込待ち.zip',
		format: 'zip',
		size: 10,
		uploadedAt: '2024-01-01T00:00:00Z',
	}
	let removed = false
	let release = () => {}
	const gate = new Promise<void>((resolve) => {
		release = resolve
	})
	await mockBooks(page, [saved])
	await page.route('**/api/read-later', async (route) => {
		if (removed) await gate
		await route
			.fulfill({
				json: { saves: removed ? [] : [{ bookId: saved.id, savedAt: 100 }] },
			})
			.catch(() => undefined)
	})
	await page.route(`**/api/read-later/${saved.id}`, (route) => {
		if (route.request().method() === 'DELETE') removed = true
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	try {
		await page.goto('/')
		const random = page.getByRole('region', { name: 'ランダムピックアップ' })
		await expect(
			random.getByRole('button', { name: `${saved.name}の保存済みを取り消す` }),
		).toBeVisible()

		await random
			.getByRole('button', { name: `${saved.name}の保存済みを取り消す` })
			.click()
		await expect.poll(() => removed).toBe(true)

		// The held reload is aborted by the native 10s timeout, not by the test.
		await expect(
			random.getByRole('button', { name: `${saved.name}を後で読むために保存` }),
		).toBeEnabled({ timeout: 13_000 })
	} finally {
		release()
	}
})
