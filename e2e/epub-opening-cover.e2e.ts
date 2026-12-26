import { expect, test, type Page } from '@playwright/test'
import {
	BlobWriter,
	TextReader,
	Uint8ArrayReader,
	ZipWriter,
} from '@zip.js/zip.js'

import { revealReader, turnPage } from './reader-actions'

// 1x1 valid PNG, used as the declared cover-image.
const coverPngBase64 =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

type ReaderView = HTMLElement & {
	renderer?: { getContents(): { doc: Document }[] }
}

const nativePage = (index: number, embedCover: boolean) =>
	`<html xmlns="http://www.w3.org/1999/xhtml"><head><meta name="viewport" content="width=600,height=800"/></head><body style="margin:0">${
		embedCover
			? '<img id="embedded-cover" src="../images/cover.png" alt="Cover" style="width:600px;height:800px"/>'
			: ''
	}<h1 id="title-${index}">Native ${index}</h1><p id="text-${index}">Synthetic page ${index}</p></body></html>`

const makeCoverEpub = async (embedCover: boolean, appendix = false) => {
	const writer = new ZipWriter(new BlobWriter())
	const pages = [1, 2, 3]
	const manifest = [
		'<item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>',
		...pages.map(
			(index) =>
				`<item id="n${index}" href="text/native${index}.xhtml" media-type="application/xhtml+xml"/>`,
		),
		...(appendix
			? [
					'<item id="appendix" href="text/appendix.xhtml" media-type="application/xhtml+xml"/>',
				]
			: []),
	].join('')
	const spine = `${pages.map((index) => `<itemref idref="n${index}"/>`).join('')}${
		appendix ? '<itemref idref="appendix" linear="no"/>' : ''
	}`
	const files: Record<string, string | Uint8Array> = {
		mimetype: 'application/epub+zip',
		'META-INF/container.xml':
			'<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
		'book.opf': `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">cover-opening</dc:identifier><dc:title>Cover opening</dc:title><dc:language>en</dc:language><meta property="rendition:layout">pre-paginated</meta></metadata><manifest>${manifest}</manifest><spine>${spine}</spine></package>`,
		'images/cover.png': new Uint8Array(Buffer.from(coverPngBase64, 'base64')),
		...Object.fromEntries(
			pages.map((index) => [
				`text/native${index}.xhtml`,
				nativePage(index, embedCover && index === 1),
			]),
		),
		...(appendix
			? {
					'text/appendix.xhtml':
						'<html xmlns="http://www.w3.org/1999/xhtml"><head><meta name="viewport" content="width=600,height=800"/></head><body><h1>Appendix</h1></body></html>',
				}
			: {}),
	}
	for (const [name, content] of Object.entries(files))
		await writer.add(
			name,
			typeof content === 'string'
				? new TextReader(content)
				: new Uint8ArrayReader(content),
		)
	return new Uint8Array(await (await writer.close()).arrayBuffer())
}

const openCoverEpub = async (
	page: Page,
	bytes: Uint8Array,
	setup: {
		viewport?: { width: number; height: number }
		settings?: {
			spread: 'auto' | 'single' | 'double'
			firstPageSingle: boolean
		}
	} = {},
) => {
	await page.setViewportSize(setup.viewport ?? { width: 800, height: 900 })
	const settings = setup.settings ?? {
		spread: 'single',
		firstPageSingle: false,
	}
	await page.addInitScript(
		(value) =>
			localStorage.setItem('shiori.reader.settings.v1', JSON.stringify(value)),
		settings,
	)
	await page.goto('/bookshelf')
	await page.waitForLoadState('networkidle')
	await chooseEpub(page, bytes)
	await expect
		.poll(() =>
			page
				.locator('[data-reader-page="primary"] foliate-view')
				.evaluate((element) => Boolean((element as ReaderView).renderer)),
		)
		.toBe(true)
	await expect(
		page.getByText('本を開いています…', { exact: true }),
	).toBeHidden()
}

const chooseEpub = (page: Page, bytes: Uint8Array) =>
	page
		.getByRole('navigation', { name: 'メインナビゲーション' })
		.locator('input[type=file]')
		.setInputFiles({
			name: 'cover.epub',
			mimeType: 'application/epub+zip',
			buffer: Buffer.from(bytes),
		})

const shownNativeTitleAt = (page: Page, pane: 'primary' | 'secondary') =>
	page
		.locator(`[data-reader-page="${pane}"] foliate-view`)
		.evaluate(
			(element) =>
				(element as ReaderView).renderer
					?.getContents()[0]
					?.doc.querySelector('h1')?.textContent ?? '',
		)
const shownNativeTitle = (page: Page) => shownNativeTitleAt(page, 'primary')

const embeddedCoverWidth = (page: Page) =>
	page
		.locator('[data-reader-page="primary"] foliate-view')
		.evaluate(
			(element) =>
				(element as ReaderView).renderer
					?.getContents()[0]
					?.doc.querySelector<HTMLImageElement>('#embedded-cover')
					?.naturalWidth ?? 0,
		)

test('a declared cover outside the spine opens ahead of native page 1', async ({
	page,
}) => {
	await page.route('**/api/reading-positions/**', (route) =>
		route.fulfill({ status: 503, json: { error: 'offline' } }),
	)
	const bytes = await makeCoverEpub(false)
	await openCoverEpub(page, bytes)
	const cover = page.getByRole('img', { name: '表紙', exact: true })
	await expect(cover).toBeVisible()
	await expect
		.poll(() => cover.evaluate((image: HTMLImageElement) => image.naturalWidth))
		.toBeGreaterThan(0)

	await turnPage(page, false)
	await expect(cover).toBeVisible()
	const cdp = await page.context().newCDPSession(page)
	await cdp.send('Input.dispatchTouchEvent', {
		type: 'touchStart',
		touchPoints: [{ x: 600, y: 400 }],
	})
	await cdp.send('Input.dispatchTouchEvent', {
		type: 'touchMove',
		touchPoints: [{ x: 200, y: 400 }],
	})
	await cdp.send('Input.dispatchTouchEvent', {
		type: 'touchEnd',
		touchPoints: [],
	})
	await cdp.detach()
	await expect(cover).toBeHidden()
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 1')
	await turnPage(page, true)
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 2')

	await revealReader(page)
	await page.getByRole('button', { name: '目次', exact: true }).click()
	const toc = page.getByRole('dialog', { name: '目次', exact: true })
	await toc.getByRole('button', { name: '表紙', exact: true }).click()
	await expect(toc).not.toBeVisible()
	await expect(cover).toBeVisible()
	await page.keyboard.press('PageDown')
	await expect(cover).toBeHidden()
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 1')
	await page.keyboard.press('PageDown')
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 2')

	await revealReader(page)
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await chooseEpub(page, bytes)
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 2')
	await expect(
		page.getByRole('img', { name: '表紙', exact: true }),
	).toHaveCount(0)

	await turnPage(page, false)
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 1')
	await revealReader(page)
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await chooseEpub(page, bytes)
	await expect(cover).toBeVisible()
	await turnPage(page, true)
	await expect(cover).toBeHidden()
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 1')

	await revealReader(page)
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await chooseEpub(page, bytes)
	await expect(cover).toBeVisible()
	const slider = page.getByRole('slider', { name: '読書の進捗' })
	const box = await slider.boundingBox()
	await slider.click({
		position: { x: box!.width - 2, y: box!.height / 2 },
	})
	await expect(cover).toBeHidden()
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 3')
})

test('the TOC end jump stops at the last linear page before a nonlinear appendix', async ({
	page,
}) => {
	await openCoverEpub(page, await makeCoverEpub(false, true))
	await expect(
		page.getByRole('img', { name: '表紙', exact: true }),
	).toBeVisible()
	await revealReader(page)
	await page.getByRole('button', { name: '目次', exact: true }).click()
	const toc = page.getByRole('dialog', { name: '目次', exact: true })
	await toc.getByRole('button', { name: '最後に進む', exact: true }).click()
	await expect(toc).not.toBeVisible()
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 3')
	await expect(
		page.getByRole('img', { name: '表紙', exact: true }),
	).toHaveCount(0)
})

test('a fixed-layout second-page resume in a spread does not open the cover', async ({
	page,
}) => {
	const bytes = await makeCoverEpub(false)
	await openCoverEpub(page, bytes, {
		viewport: { width: 500, height: 900 },
		settings: { spread: 'auto', firstPageSingle: false },
	})
	const cover = page.getByRole('img', { name: '表紙', exact: true })
	await expect(cover).toBeVisible()
	await turnPage(page, true)
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 1')
	await turnPage(page, true)
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 2')

	await revealReader(page)
	await page.getByRole('button', { name: '本を閉じる' }).click()
	await page.setViewportSize({ width: 900, height: 900 })
	await chooseEpub(page, bytes)
	await expect.poll(() => shownNativeTitleAt(page, 'primary')).toBe('Native 1')
	await expect
		.poll(() => shownNativeTitleAt(page, 'secondary'))
		.toBe('Native 2')
	await expect(cover).toHaveCount(0)
})

test('a spine page that embeds the declared cover opens directly on native page 1', async ({
	page,
}) => {
	await openCoverEpub(page, await makeCoverEpub(true))
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 1')
	await expect.poll(() => embeddedCoverWidth(page)).toBeGreaterThan(0)
	await expect(
		page.getByRole('img', { name: '表紙', exact: true }),
	).toHaveCount(0)

	await turnPage(page, true)
	await expect.poll(() => shownNativeTitle(page)).toBe('Native 2')
})
