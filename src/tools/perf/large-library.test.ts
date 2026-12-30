import {
	TextWriter,
	Uint8ArrayReader,
	type FileEntry,
	ZipReader,
} from '@zip.js/zip.js'
import { describe, expect, test } from 'vite-plus/test'

import { filterBooks } from '#lib/library/bookshelf'

import {
	buildLargeEpub,
	buildLargeLibrary,
	parseBookCount,
} from './large-library.ts'
import { perfTargets } from './targets.ts'

const smallEpub = { pages: 4, pageBytes: 2048 }
const sha256Hex = async (bytes: Uint8Array) =>
	Array.from(
		new Uint8Array(
			await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)),
		),
		(byte) => byte.toString(16).padStart(2, '0'),
	).join('')

describe('buildLargeLibrary', () => {
	test('builds the requested count with unique 64-hex ids and the searchable target', async () => {
		const library = await buildLargeLibrary({ count: 500, epub: smallEpub })
		const ids = library.books.map((book) => book.id)

		expect(library.books).toHaveLength(500)
		expect(new Set(ids).size).toBe(500)
		expect(ids.every((id) => /^[0-9a-f]{64}$/.test(id))).toBe(true)
		expect(
			library.books.filter((book) => book.name === perfTargets.large.name),
		).toHaveLength(1)
	})

	test('includes the initial shelf probe in the first series', async () => {
		const library = await buildLargeLibrary({ count: 12, epub: smallEpub })
		const probe = library.books.filter(
			(book) => book.name === perfTargets.large.shelfName,
		)

		expect(probe).toHaveLength(1)
		expect(probe[0]!.series).toBe('シリーズ1')
	})

	test('finds only the target with the search text the journey types', async () => {
		const library = await buildLargeLibrary({ count: 5000, epub: smallEpub })

		const hits = filterBooks(library.books, {
			query: perfTargets.large.search,
			format: 'all',
			genre: 'all',
		})

		expect(hits.map((book) => book.name)).toEqual([perfTargets.large.name])
	})

	test('gives the target real bytes whose size and hash match the metadata', async () => {
		const library = await buildLargeLibrary({ count: 20, epub: smallEpub })
		const target = library.books.find(
			(book) => book.name === perfTargets.large.name,
		)!
		const file = library.files.get(target.id)!

		expect(library.files.size).toBe(1)
		expect(file.contentType).toBe('application/epub+zip')
		expect(target.size).toBe(file.body.byteLength)
		expect(await sha256Hex(file.body)).toBe(target.id)
	})

	test('groups books into series of varied sizes', async () => {
		const library = await buildLargeLibrary({ count: 500, epub: smallEpub })
		const sizes = new Map<string, number>()
		for (const book of library.books)
			sizes.set(book.series!, (sizes.get(book.series!) ?? 0) + 1)
		const counts = [...sizes.values()]

		expect(sizes.size).toBeGreaterThan(20)
		expect(Math.max(...counts)).toBeGreaterThanOrEqual(15)
		expect(Math.min(...counts)).toBeLessThanOrEqual(2)
	})

	test('keeps the 10,000-book catalog JSON under the 4 MiB server limit', async () => {
		const library = await buildLargeLibrary({ count: 10_000, epub: smallEpub })
		const json = JSON.stringify({ books: library.books })

		expect(Buffer.byteLength(json)).toBeLessThan(4 * 1024 * 1024)
	})
})

describe('buildLargeEpub', () => {
	const openEntries = async (bytes: Uint8Array) =>
		(await new ZipReader(new Uint8ArrayReader(bytes)).getEntries()).filter(
			(entry): entry is FileEntry => !entry.directory,
		)
	const readText = async (entries: FileEntry[], name: string) => {
		const entry = entries.find((item) => item.filename === name)!
		return entry.getData(new TextWriter())
	}

	test('stores mimetype first and uncompressed', async () => {
		const entries = await openEntries(await buildLargeEpub(smallEpub))

		expect(entries[0]!.filename).toBe('mimetype')
		expect(entries[0]!.compressionMethod).toBe(0)
	})

	test('writes one page per spine item with rtl direction and spread properties', async () => {
		const entries = await openEntries(await buildLargeEpub(smallEpub))
		const opf = await readText(entries, 'book.opf')
		const itemrefs = opf.match(/<itemref [^>]*\/>/g) ?? []

		expect(opf).toContain('page-progression-direction="rtl"')
		expect(itemrefs).toHaveLength(4)
		expect(itemrefs[0]).toContain('rendition:page-spread-center')
		expect(itemrefs[1]).toContain('page-spread-right')
		expect(itemrefs[2]).toContain('page-spread-left')
	})

	test('declares an explicit cover image and writes page images of the requested size', async () => {
		const entries = await openEntries(await buildLargeEpub(smallEpub))
		const opf = await readText(entries, 'book.opf')
		const image = entries.find((item) => item.filename === 'image/i0001.jpg')!

		expect(opf).toContain('properties="cover-image"')
		expect(image.uncompressedSize).toBe(2048)
		expect(
			entries.filter((item) => item.filename.startsWith('image/')),
		).toHaveLength(4)
	})
})

describe('parseBookCount', () => {
	test('defaults to 5,000 books when unset', () => {
		expect(parseBookCount(undefined)).toBe(5000)
	})

	test('accepts integers from 12 to 10,000', () => {
		expect(parseBookCount('12')).toBe(12)
		expect(parseBookCount('10000')).toBe(10_000)
	})

	test('rejects out-of-range and non-integer values', () => {
		for (const value of ['11', '10001', '1.5', '-3', 'abc', ''])
			expect(() => parseBookCount(value)).toThrow('PERF_BOOKS')
	})
})
