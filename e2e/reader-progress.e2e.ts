import { expect, test } from '@playwright/test'
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'

import { revealReader, turnPage } from './reader-actions'

test('ZIP progress follows visible pages, remaining pages, and completion', async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem(
			'shiori.reader.settings.v1',
			JSON.stringify({ spread: 'double', firstPageSingle: true }),
		)
	})
	const pixel = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII=',
		'base64',
	)
	const writer = new ZipWriter(new BlobWriter())
	for (let index = 1; index <= 6; index++)
		await writer.add(`${index}.png`, new Uint8ArrayReader(pixel))
	const buffer = Buffer.from(await (await writer.close()).arrayBuffer())
	await page.goto('/bookshelf')
	await page.waitForLoadState('networkidle')
	await page.locator('input[type=file]').setInputFiles({
		name: 'synthetic.zip',
		mimeType: 'application/zip',
		buffer,
	})

	const progress = page.getByRole('slider', { name: '読書の進捗' })
	await expect(page.getByRole('button', { name: '最初に戻る' })).toHaveCount(0)
	await revealReader(page)
	await page.getByRole('button', { name: '目次', exact: true }).click()
	const initialToc = page.getByRole('dialog', { name: '目次', exact: true })
	await expect(
		initialToc.getByRole('button', { name: '表紙', exact: true }),
	).toBeDisabled()
	await expect(
		initialToc.getByRole('button', { name: '最後に進む', exact: true }),
	).toBeEnabled()
	await initialToc.getByRole('button', { name: '目次を閉じる' }).click()
	const progressBox = await progress.boundingBox()
	expect(progressBox).not.toBeNull()
	expect(progressBox!.height).toBeGreaterThanOrEqual(24)
	await expect(progress).toHaveAttribute(
		'aria-valuetext',
		'1/6、17%、あと5ページ',
	)
	await expect(
		page.locator('footer', {
			has: page.getByRole('slider', { name: '読書の進捗' }),
		}),
	).toHaveText('1/6')
	await expect(page.getByTitle('1/6、17%、あと5ページ')).toBeVisible()
	await turnPage(page, true)
	await expect(progress).toHaveAttribute(
		'aria-valuetext',
		'2–3/6、50%、あと3ページ',
	)
	await expect(page.getByTitle('2–3/6、50%、あと3ページ')).toBeVisible()
	await expect(
		page.locator('footer', {
			has: page.getByRole('slider', { name: '読書の進捗' }),
		}),
	).toHaveText('2–3/6')
	await turnPage(page, true)
	await turnPage(page, true)
	await expect(progress).toHaveAttribute(
		'aria-valuetext',
		'6/6、100%、最終ページ',
	)
	// A mouse right-click goes back one spread; a touch long-press does not.
	await expect(page.getByRole('region', { name: 'おわり' })).toBeVisible()
	await page
		.getByRole('main', { name: '読書ページ' })
		.click({ button: 'right' })
	await expect(progress).toHaveAttribute(
		'aria-valuetext',
		'4–5/6、83%、あと1ページ',
	)
	const touchMenuDefaultPrevented = await page
		.getByRole('img', { name: '画像 4 / 6' })
		.evaluate(
			(element) =>
				!element.dispatchEvent(
					new PointerEvent('contextmenu', {
						bubbles: true,
						cancelable: true,
						pointerType: 'touch',
					}),
				),
		)
	expect(touchMenuDefaultPrevented).toBe(false)
	await revealReader(page)
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await page
		.getByRole('navigation', { name: 'メインナビゲーション' })
		.locator('input[type=file]')
		.setInputFiles({
			name: 'synthetic.zip',
			mimeType: 'application/zip',
			buffer,
		})
	const reopened = page.getByRole('slider', { name: '読書の進捗' })
	// Reselecting the same file restores the saved position instead of restarting.
	await expect(reopened).toHaveAttribute(
		'aria-valuetext',
		'4–5/6、83%、あと1ページ',
	)
	await revealReader(page)
	await page.getByRole('button', { name: '目次', exact: true }).click()
	const toc = page.getByRole('dialog', { name: '目次', exact: true })
	await toc.getByRole('button', { name: '表紙', exact: true }).click()
	await expect(toc).not.toBeVisible()
	await expect(reopened).toHaveAttribute(
		'aria-valuetext',
		'1/6、17%、あと5ページ',
	)
	await revealReader(page)
	await page.getByRole('button', { name: '目次', exact: true }).click()
	await expect(
		toc.getByRole('button', { name: '表紙', exact: true }),
	).toBeDisabled()
	await toc.getByRole('button', { name: '最後に進む', exact: true }).click()
	await expect(toc).not.toBeVisible()
	await expect(reopened).toHaveAttribute(
		'aria-valuetext',
		'6/6、100%、最終ページ',
	)
})

test('rapid clicks around ZIP pages never select the reading stage', async ({
	page,
}) => {
	await page.setViewportSize({ width: 800, height: 900 })
	await page.addInitScript(() => {
		localStorage.setItem(
			'shiori.reader.settings.v1',
			JSON.stringify({ spread: 'single' }),
		)
	})
	const pixel = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZt8AAAAASUVORK5CYII=',
		'base64',
	)
	const writer = new ZipWriter(new BlobWriter())
	for (let index = 1; index <= 3; index++)
		await writer.add(`${index}.png`, new Uint8ArrayReader(pixel))
	await page.goto('/bookshelf')
	await page.waitForLoadState('networkidle')
	await page.locator('input[type=file]').setInputFiles({
		name: 'select.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(await (await writer.close()).arrayBuffer()),
	})
	await expect(page.getByRole('img', { name: '画像 1 / 3' })).toBeVisible()
	const stage = (await page
		.getByRole('main', { name: '読書ページ' })
		.boundingBox())!
	// The stage padding beside the image is where repeated clicks used to start a selection.
	for (const clickCount of [1, 2, 3])
		await page.mouse.click(stage.x + 4, stage.y + stage.height / 2, {
			clickCount,
		})
	expect(
		await page.evaluate(() => document.getSelection()?.isCollapsed ?? true),
	).toBe(true)
})
