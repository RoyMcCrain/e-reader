import { createHash } from 'node:crypto'

import { expect, test } from '@playwright/test'
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'

import { revealReader, turnPage } from './reader-actions'

const persistedNumber = (
	page: import('@playwright/test').Page,
	key: 'fontSize' | 'lineHeight',
) =>
	page.evaluate((setting) => {
		const stored: unknown = JSON.parse(
			localStorage.getItem('shiori.reader.settings.v1') ?? '{}',
		)
		if (typeof stored !== 'object' || stored === null || !(setting in stored))
			return undefined
		const settings = stored as Record<string, unknown>
		const value = settings[setting]
		return typeof value === 'number' ? value : undefined
	}, key)

const makeArchive = async () => {
	const writer = new ZipWriter(new BlobWriter())
	const pixel = Uint8Array.from(
		Buffer.from(
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII=',
			'base64',
		),
	)
	for (const name of ['1.png', '2.png', '3.png'])
		await writer.add(name, new Uint8ArrayReader(pixel))
	return Buffer.from(await (await writer.close()).arrayBuffer())
}

test('config overlays a live book and disables its keyboard input', async ({
	page,
}) => {
	await page.goto('/config')
	await page.waitForLoadState('networkidle')
	const spread = page.getByRole('combobox', { name: '見開き' })
	await expect(spread).toBeVisible()
	for (let index = 0; index < 5; index += 1) {
		if (await spread.evaluate((element) => element === document.activeElement))
			break
		await page.keyboard.press('Tab')
	}
	await expect(spread).toBeFocused()
	const spreadFocus = await spread.evaluate((element) => {
		const style = getComputedStyle(element)
		return {
			outlineStyle: style.outlineStyle,
			outlineWidth: Number.parseFloat(style.outlineWidth),
		}
	})
	expect(spreadFocus).toEqual({ outlineStyle: 'solid', outlineWidth: 3 })
	for (const control of [
		spread,
		page.getByRole('checkbox', { name: /先頭ページを表紙/ }),
		page.getByLabel('文字サイズ', { exact: true }),
	]) {
		const box = await control.boundingBox()
		expect(box).not.toBeNull()
		expect(box!.width).toBeGreaterThanOrEqual(24)
		expect(box!.height).toBeGreaterThanOrEqual(24)
	}
	expect(
		await page.evaluate(() =>
			localStorage.getItem('shiori.reader.settings.v1'),
		),
	).toBeNull()
	await page.getByRole('combobox', { name: '見開き' }).selectOption('single')
	await page.getByRole('button', { name: '戻る' }).click()
	await page.waitForLoadState('networkidle')
	await page.goto('/bookshelf')
	await page.waitForLoadState('networkidle')
	await page.locator('input[type=file]').setInputFiles({
		name: 'comic.zip',
		mimeType: 'application/zip',
		buffer: await makeArchive(),
	})
	await expect(page.getByRole('img', { name: '画像 1 / 3' })).toBeVisible()
	await turnPage(page, true)
	await expect(page.getByRole('img', { name: '画像 2 / 3' })).toBeVisible()
	await revealReader(page)
	await page.getByRole('button', { name: '設定' }).click()
	await expect(
		page.getByRole('heading', { name: '表示', exact: true }),
	).toBeVisible()
	const readerShell = page.locator('[aria-hidden="true"]').filter({
		has: page.locator('img[alt="画像 2 / 3"]'),
	})
	await expect(readerShell).toHaveCount(1)
	await expect(readerShell).toHaveCSS('visibility', 'hidden')
	await expect(page.locator('img[alt="画像 2 / 3"]')).toBeAttached()
	await expect(page.locator('img[alt="画像 2 / 3"]')).toBeHidden()
	await page.keyboard.press('ArrowRight')
	await expect(page.locator('img[alt="画像 2 / 3"]')).toBeHidden()
	const fontSize = page.getByLabel('文字サイズの値')
	await fontSize.click()
	await fontSize.press('Control+A')
	await page.keyboard.type('24')
	await fontSize.press('Tab')
	await expect.poll(() => persistedNumber(page, 'fontSize')).toBe(24)
	const lineHeight = page.getByLabel('行間の値')
	await lineHeight.click()
	await lineHeight.press('Control+A')
	await page.keyboard.type('2.1')
	await lineHeight.press('Enter')
	await expect(lineHeight).toHaveValue('2.1')
	await expect.poll(() => persistedNumber(page, 'lineHeight')).toBe(2.1)
	await page.getByRole('button', { name: '読書に戻る' }).click()
	await expect(page.getByRole('img', { name: '画像 2 / 3' })).toBeVisible()
	await page.getByRole('button', { name: '設定' }).click()
	await expect(page.getByLabel('文字サイズの値')).toHaveValue('24')
	await page.reload()
	await expect(page.getByLabel('行間の値')).toHaveValue('2.1')
	expect(await page.evaluate(() => Object.keys(localStorage))).not.toContain(
		'file',
	)
	await page.getByRole('button', { name: '初期設定に戻す' }).click()
	await expect(page.getByLabel('行間の値')).toHaveValue('1.8')
	await expect.poll(() => persistedNumber(page, 'lineHeight')).toBe(1.8)
	await expect.poll(() => persistedNumber(page, 'fontSize')).toBe(16)
})

test('manga margins are stored separately and apply to zip books', async ({
	page,
}) => {
	await page.goto('/bookshelf')
	await page.waitForLoadState('networkidle')
	await page.locator('input[type=file]').setInputFiles({
		name: 'comic.zip',
		mimeType: 'application/zip',
		buffer: await makeArchive(),
	})
	await expect(page.getByRole('img', { name: '画像 1 / 3' })).toBeVisible()
	const host = page.getByLabel('読書ページ')
	const paddingLeft = () =>
		host.evaluate((element) =>
			Number.parseFloat(getComputedStyle(element).paddingLeft),
		)
	expect(await paddingLeft()).toBe(8)
	await revealReader(page)
	await page.getByRole('button', { name: '設定' }).click()
	// 漫画ターゲットで全体を20にすると fixedMargin* にだけ書き込まれる。
	await page.getByRole('button', { name: '漫画' }).click()
	const all = page.getByLabel('全体の値')
	await all.click()
	await all.press('Control+A')
	await page.keyboard.type('20')
	await all.press('Tab')
	await expect
		.poll(() =>
			page.evaluate(() => {
				const stored: unknown = JSON.parse(
					localStorage.getItem('shiori.reader.settings.v1') ?? '{}',
				)
				if (typeof stored !== 'object' || stored === null) return 'missing'
				const settings = stored as Record<string, unknown>
				return `${String(settings.fixedMarginLeft)}/${'marginLeft' in settings ? String(settings.marginLeft) : 'unset'}`
			}),
		)
		.toBe('20/8')
	// 本へ戻るとzipの余白は20になる。
	await page.getByRole('button', { name: '読書に戻る' }).click()
	await expect.poll(paddingLeft).toBe(20)
	// テキストの本の余白は8のまま。漫画を選び直すと20が残っている。
	await page.getByRole('button', { name: '設定' }).click()
	await page.getByRole('button', { name: 'テキストの本' }).click()
	await expect(page.getByLabel('全体の値')).toHaveValue('8')
	await page.getByRole('button', { name: '漫画' }).click()
	await expect(page.getByLabel('全体の値')).toHaveValue('20')
	// 対象の選択はリロードしても残る。
	await page.reload()
	await page.waitForLoadState('networkidle')
	await expect(page.getByRole('button', { name: '漫画' })).toHaveAttribute(
		'aria-pressed',
		'true',
	)
})

// Synthetic catalog for the open file; the id is the file's own SHA-256 so the match is real.
const mockCatalog = async (
	page: import('@playwright/test').Page,
	catalog: object[],
	listGate: () => Promise<void> | undefined = () => undefined,
	initialStatuses: Record<string, 'reading' | 'finished'> = {},
) => {
	const patches: unknown[] = []
	const statusWrites: {
		method: string
		bookId: string
		body?: unknown
	}[] = []
	const statuses = new Map(Object.entries(initialStatuses))
	let committed = catalog
	await page.route('**/api/reading-positions', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ positions: [] }),
		}),
	)
	await page.route('**/api/reading-status', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				statuses: [...statuses].map(([bookId, status]) => ({ bookId, status })),
			}),
		}),
	)
	await page.route('**/api/reading-status/*', (route) => {
		const bookId =
			new URL(route.request().url()).pathname.split('/').pop() ?? ''
		const method = route.request().method()
		if (method === 'PUT') {
			const body = route.request().postDataJSON() as { status?: string }
			statusWrites.push({ method, bookId, body })
			if (body.status === 'reading' || body.status === 'finished')
				statuses.set(bookId, body.status)
		} else if (method === 'DELETE') {
			statusWrites.push({ method, bookId })
			statuses.delete(bookId)
		} else if (method === 'POST') {
			statusWrites.push({
				method,
				bookId,
				body: route.request().postDataJSON(),
			})
			if (!statuses.has(bookId)) statuses.set(bookId, 'reading')
		}
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		})
	})
	let listed = 0
	await page.route('**/api/books', async (route) => {
		if (route.request().method() === 'GET') {
			listed += 1
			await listGate()
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({ books: committed }),
			})
		}
		const body = route.request().postDataJSON() as {
			ids: string[]
			changes: Record<string, unknown>
		}
		patches.push(body)
		committed = committed.map((book) =>
			body.ids.includes((book as { id: string }).id)
				? { ...book, ...body.changes }
				: book,
		)
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ books: committed }),
		})
	})
	await page.route('**/api/books/**', (route) =>
		route.fulfill({ status: 500, body: 'unexpected book request' }),
	)
	return { patches, statusWrites, listed: () => listed }
}

const openLocalBookInSettings = async (
	page: import('@playwright/test').Page,
	name: string,
	archive: Buffer,
	// A test that holds the list request open replaces the idle wait, which would never end.
	shelfReady: () => Promise<void> = () => page.waitForLoadState('networkidle'),
) => {
	await page.goto('/bookshelf')
	await shelfReady()
	await page.locator('input[type=file]').setInputFiles({
		name,
		mimeType: 'application/zip',
		buffer: archive,
	})
	await expect(page.getByRole('img', { name: '画像 1 / 3' })).toBeVisible()
	await revealReader(page)
	await page.getByRole('button', { name: '設定' }).click()
	await expect(
		page.getByRole('heading', { name: '表示', exact: true }),
	).toBeVisible()
}

test('config edits only the open local book that is in the catalog', async ({
	page,
}) => {
	const archive = await makeArchive()
	const currentId = createHash('sha256').update(archive).digest('hex')
	const other = {
		id: 'e'.repeat(64),
		name: '別の本.epub',
		format: 'epub',
		size: 10,
	}
	const current = {
		id: currentId,
		name: 'current.zip',
		format: 'zip',
		size: archive.byteLength,
		series: '旧シリーズ',
	}
	const { patches, statusWrites } = await mockCatalog(
		page,
		[current, other],
		() => undefined,
		{ [currentId]: 'reading' },
	)
	await openLocalBookInSettings(page, 'current.zip', archive)
	const section = page.getByRole('region', { name: '書籍情報' })
	await expect(
		section.getByRole('textbox', { name: 'ファイル名' }),
	).toHaveValue('current')
	await expect(section.getByText('別の本')).toHaveCount(0)
	await section.getByRole('textbox', { name: 'ファイル名' }).fill('新しい名前')
	await section
		.getByRole('textbox', { name: 'シリーズ（空欄で未設定）' })
		.fill('新シリーズ')
	await section.getByRole('button', { name: '書籍情報を保存' }).click()
	await expect(section.getByText('書籍情報を保存しました。')).toBeVisible()
	expect(patches).toEqual([
		{
			kind: 'books',
			ids: [currentId],
			changes: { name: '新しい名前.zip', series: '新シリーズ' },
		},
	])
	await expect(
		section.getByRole('textbox', { name: 'ファイル名' }),
	).toHaveValue('新しい名前')
	const readingStatus = section.getByRole('button', {
		name: '読書状態を途中にする',
	})
	await expect(readingStatus).toHaveAttribute('aria-pressed', 'true')
	await expect(readingStatus.locator('svg')).toHaveCount(1)
	await section.getByRole('button', { name: '読書状態を完了にする' }).click()
	await expect.poll(() => statusWrites).toHaveLength(1)
	expect(statusWrites[0]).toMatchObject({
		method: 'PUT',
		bookId: currentId,
	})
	expect(statusWrites[0]?.body).toEqual({ status: 'finished' })
	await expect(
		section.getByRole('button', { name: '読書状態を完了にする' }),
	).toHaveAttribute('aria-pressed', 'true')
	await page.setViewportSize({ width: 320, height: 700 })
	const dimensions = await page.evaluate(() => ({
		client: document.documentElement.clientWidth,
		scroll: document.documentElement.scrollWidth,
	}))
	expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client)
})

test('config holds the book editor space with a skeleton while the catalog loads', async ({
	page,
}) => {
	const archive = await makeArchive()
	const currentId = createHash('sha256').update(archive).digest('hex')
	// The first list request is held: once a list is saved, a lookup is answered from it at once.
	let releaseLookup = () => {}
	const hold = new Promise<void>((resolve) => {
		releaseLookup = resolve
	})
	const catalog = await mockCatalog(
		page,
		[
			{
				id: currentId,
				name: 'current.zip',
				format: 'zip',
				size: archive.byteLength,
			},
		],
		() => hold,
	)
	// The request is sent after hydration, so the file input is ready by then.
	await openLocalBookInSettings(page, 'current.zip', archive, () =>
		expect.poll(() => catalog.listed()).toBe(1),
	)
	const section = page.getByRole('region', { name: '書籍情報' })
	await expect(section).toHaveAttribute('aria-busy', 'true')
	await expect(section.getByText('書籍情報を読み込んでいます…')).toBeAttached()
	const display = page.getByRole('heading', { name: '表示', exact: true })
	const before = await display.boundingBox()
	releaseLookup()
	await expect(
		section.getByRole('textbox', { name: 'ファイル名' }),
	).toHaveValue('current')
	await expect(section).toHaveAttribute('aria-busy', 'false')
	const after = await display.boundingBox()
	expect(before).not.toBeNull()
	expect(after).not.toBeNull()
	expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1)
})

test('config keeps the book editor space for a local file missing from the catalog', async ({
	page,
}) => {
	const archive = await makeArchive()
	// The first list request is held, so the skeleton is on screen until it is released.
	let releaseLookup = () => {}
	const hold = new Promise<void>((resolve) => {
		releaseLookup = resolve
	})
	const catalog = await mockCatalog(
		page,
		[{ id: 'f'.repeat(64), name: '別の本.epub', format: 'epub', size: 10 }],
		() => hold,
	)
	await openLocalBookInSettings(page, 'unlisted.zip', archive, () =>
		expect.poll(() => catalog.listed()).toBe(1),
	)
	const section = page.getByRole('region', { name: '書籍情報' })
	await expect(section).toHaveAttribute('aria-busy', 'true')
	const display = page.getByRole('heading', { name: '表示', exact: true })
	const loading = await display.boundingBox()
	releaseLookup()
	await expect(
		section.getByText('この本は書庫にありません。', { exact: false }),
	).toBeVisible()
	await expect(section).toHaveAttribute('aria-busy', 'false')
	await expect(section.getByRole('textbox')).toHaveCount(0)
	await expect(section.getByRole('button')).toHaveCount(0)
	// The notice replaces the skeleton in the same space; the settings must not move.
	const settled = await display.boundingBox()
	expect(loading).not.toBeNull()
	expect(settled).not.toBeNull()
	expect(Math.abs(settled!.y - loading!.y)).toBeLessThanOrEqual(1)
})

test('config tells a failed catalog lookup apart from a missing book', async ({
	page,
}) => {
	const archive = await makeArchive()
	await mockCatalog(page, [])
	await openLocalBookInSettings(page, 'any.zip', archive)
	await page.unroute('**/api/books')
	await page.route('**/api/books', (route) =>
		route.fulfill({ status: 503, body: 'unavailable' }),
	)
	await page.getByRole('button', { name: '読書に戻る' }).click()
	await revealReader(page)
	await page.getByRole('button', { name: '設定' }).click()
	const section = page.getByRole('region', { name: '書籍情報' })
	await expect(
		section.getByText('書籍情報を読み込めませんでした。'),
	).toBeVisible()
	await expect(
		section.getByText('この本は書庫にありません。', { exact: false }),
	).toHaveCount(0)
})

test.describe('on a touch device', () => {
	test.use({
		isMobile: true,
		hasTouch: true,
		viewport: { width: 393, height: 851 },
	})

	test('a tap on the slider does not change the value but a drag does', async ({
		page,
	}) => {
		await page.goto('/config')
		const slider = page.getByLabel('行間', { exact: true })
		await expect(slider).toBeVisible()
		const box = await slider.boundingBox()
		const y = box!.y + box!.height / 2
		// タップ: 左端を叩いても値は動かない
		await page.touchscreen.tap(box!.x + 4, y)
		await expect(page.getByLabel('行間の値')).toHaveValue('1.8')
		expect(
			await page.evaluate(() =>
				localStorage.getItem('shiori.reader.settings.v1'),
			),
		).toBeNull()
		// 横ドラッグ: 値が変わり保存される
		const cdp = await page.context().newCDPSession(page)
		const startX = box!.x + box!.width / 2
		await cdp.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: startX, y }],
		})
		for (let i = 1; i <= 6; i += 1) {
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ x: startX + i * 15, y }],
			})
		}
		await cdp.send('Input.dispatchTouchEvent', {
			type: 'touchEnd',
			touchPoints: [],
		})
		await expect
			.poll(() => persistedNumber(page, 'lineHeight'))
			.toBeGreaterThan(1.8)
	})
})
