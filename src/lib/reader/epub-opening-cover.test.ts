import type { EpubBook } from 'foliate-js/epub.js'
import { describe, expect, test, vi } from 'vite-plus/test'

import {
	archivePath,
	createOpeningCover,
	type BookLoader,
} from '#lib/reader/epub-opening-cover'

const MIB = 1024 * 1024

const loaderOf = (overrides: Partial<BookLoader> = {}): BookLoader => ({
	loadText: async () => null,
	loadBlob: async () => new Blob(['png'], { type: 'image/png' }),
	getSize: () => 3,
	...overrides,
})

const bookOf = (book: {
	cover?: { href: string; mediaType: string }
	sections?: { id: string }[]
	landmarks?: { type?: string[]; href: string }[] | null
}) =>
	({
		resources: { cover: book.cover },
		sections: book.sections ?? [],
		landmarks: book.landmarks ?? null,
	}) as unknown as EpubBook

const pngCover = { href: 'OEBPS/images/cover.png', mediaType: 'image/png' }
const signal = () => new AbortController().signal

describe('createOpeningCover preflight', () => {
	test('does not offer SVG or other non-raster cover declarations', async () => {
		const book = bookOf({
			cover: { href: 'OEBPS/cover.svg', mediaType: 'image/svg+xml' },
		})
		await expect(createOpeningCover(book, loaderOf(), signal())).resolves.toBe(
			undefined,
		)
	})

	test('rejects an oversized declared cover before reading its bytes', async () => {
		const loadBlob = vi.fn(async () => new Blob(['png'], { type: 'image/png' }))
		const book = bookOf({ cover: pngCover })
		const cover = await createOpeningCover(
			book,
			loaderOf({ getSize: () => 3 * MIB, loadBlob }),
			signal(),
		)
		expect(cover).toBeUndefined()
		expect(loadBlob).not.toHaveBeenCalled()
	})

	test('a cover that is also a reading-order document is not offered', async () => {
		const book = bookOf({
			cover: pngCover,
			sections: [{ id: 'OEBPS/images/cover.png' }],
		})
		const loadBlob = vi.fn(async () => new Blob(['png'], { type: 'image/png' }))
		await expect(
			createOpeningCover(book, loaderOf({ loadBlob }), signal()),
		).resolves.toBeUndefined()
		expect(loadBlob).not.toHaveBeenCalled()
	})

	test('a cover landmark that targets the reading order suppresses the cover', async () => {
		const book = bookOf({
			cover: pngCover,
			sections: [{ id: 'OEBPS/text/ch1.xhtml' }],
			landmarks: [{ type: ['cover'], href: 'text/ch1.xhtml#cover' }],
		})
		const loadBlob = vi.fn(async () => new Blob(['png'], { type: 'image/png' }))
		await expect(
			createOpeningCover(book, loaderOf({ loadBlob }), signal()),
		).resolves.toBeUndefined()
		expect(loadBlob).not.toHaveBeenCalled()
	})

	test('an already aborted signal offers no cover without reading', async () => {
		const controller = new AbortController()
		controller.abort()
		const loadBlob = vi.fn(async () => new Blob(['png'], { type: 'image/png' }))
		const book = bookOf({ cover: pngCover })
		await expect(
			createOpeningCover(book, loaderOf({ loadBlob }), controller.signal),
		).resolves.toBeUndefined()
		expect(loadBlob).not.toHaveBeenCalled()
	})
})

describe('archivePath', () => {
	test('resolves relative refs against the containing document', () => {
		expect(archivePath('../images/cover.png', 'OEBPS/text/ch1.xhtml')).toBe(
			'OEBPS/images/cover.png',
		)
	})

	test('drops query and fragment and decodes percent escapes', () => {
		expect(archivePath('images/my%20cover.png?v=2#x', 'OEBPS/a.xhtml')).toBe(
			'OEBPS/images/my cover.png',
		)
	})

	test('does not resolve external URLs', () => {
		expect(archivePath('https://example.com/cover.png')).toBeUndefined()
		expect(archivePath('//example.com/cover.png')).toBeUndefined()
	})
})
