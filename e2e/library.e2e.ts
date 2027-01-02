import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'

const bookId = 'a'.repeat(64)
const pixel = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII=',
	'base64',
)

const makeZip = async (names: string[]) => {
	const writer = new ZipWriter(new BlobWriter())
	for (const name of names) await writer.add(name, new Uint8ArrayReader(pixel))
	return Buffer.from(await (await writer.close()).arrayBuffer())
}

// The first download waits on `hold` when given; later downloads are served at once.
const routeLibrary = async (
	page: Page,
	archive: Buffer,
	hold?: Promise<void>,
) => {
	const requests = { book: 0 }
	await page.route('**/api/books**', async (route) => {
		const url = new URL(route.request().url())
		if (url.pathname === '/api/books') {
			await route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					books: [
						{
							id: bookId,
							name: 'sample-fixture.zip',
							format: 'zip',
							size: archive.length,
						},
					],
				}),
			})
		} else if (url.pathname === `/api/books/${bookId}`) {
			requests.book += 1
			if (hold && requests.book === 1) await hold
			await route.fulfill({
				status: 200,
				contentType: 'application/zip',
				body: archive,
			})
		} else {
			await route.fulfill({
				status: 200,
				contentType: 'application/zip',
				body: archive,
			})
		}
	})
	return requests
}

const deferred = () => {
	let release = () => {}
	const promise = new Promise<void>((resolve) => {
		release = resolve
	})
	return { promise, release }
}

test('opens an unassigned private ZIP from its own cover and keeps settings', async ({
	page,
}) => {
	const archive = await makeZip(['page.png'])
	const gate = deferred()
	await routeLibrary(page, archive, gate.promise)
	await page.goto('/bookshelf')
	await page.waitForLoadState('networkidle')
	const cover = page.getByRole('button', {
		name: 'sample-fixture.zip、ZIP',
		exact: true,
	})
	await cover.click()
	const reader = page.locator('[data-reader-root]')
	await expect(reader).toBeVisible()
	await expect(
		reader.getByRole('region', { name: 'sample-fixture' }),
	).toBeVisible()
	const downloadStatus = reader.getByRole('status', {
		name: '本をダウンロードしています…',
	})
	await expect(downloadStatus).toBeVisible()
	const spinner = downloadStatus.locator('span[aria-hidden="true"]')
	await expect(spinner).toBeVisible()
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await expect(spinner).toHaveCSS('animation-duration', '2s')
	await page.emulateMedia({ reducedMotion: 'no-preference' })
	await expect(page).toHaveURL(/\/bookshelf$/)
	gate.release()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	await page.getByRole('button', { name: '設定' }).click()
	await expect(
		page.getByRole('heading', { name: '表示', exact: true }),
	).toBeVisible()
	await page.getByRole('button', { name: '読書に戻る' }).click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await expect(page).toHaveURL(/\/bookshelf$/)
	await expect(cover).toBeVisible()
})

test('closing a pending book aborts its download and a new open still works', async ({
	page,
}) => {
	const archive = await makeZip(['page.png'])
	const gate = deferred()
	const requests = await routeLibrary(page, archive, gate.promise)
	await page.goto('/bookshelf')
	await page.waitForLoadState('networkidle')
	const cover = page.getByRole('button', {
		name: 'sample-fixture.zip、ZIP',
		exact: true,
	})
	await cover.click()
	const reader = page.locator('[data-reader-root]')
	await expect(reader).toBeVisible()
	const aborted = page.waitForEvent(
		'requestfailed',
		(request) => new URL(request.url()).pathname === `/api/books/${bookId}`,
	)
	await reader.getByRole('button', { name: '本を閉じる' }).click()
	await expect(reader).toHaveCount(0)
	await aborted
	await cover.click()
	await expect(page.getByRole('img', { name: '画像 1 / 1' })).toBeVisible()
	expect(requests.book).toBe(2)
	gate.release()
})
