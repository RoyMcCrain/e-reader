import {
	BlobWriter,
	TextReader,
	Uint8ArrayReader,
	ZipWriter,
} from '@zip.js/zip.js'

import type { BookGenre } from '#lib/library/genres'
import type { CloudBook } from '#lib/library/types'

import type { MockFile, MockLibrary } from '../../mocks/data.ts'
import { perfTargets } from './targets.ts'

export interface EpubOptions {
	pages: number
	pageBytes: number
}

export const defaultEpub: EpubOptions = { pages: 200, pageBytes: 400 * 1024 }

const defaultBookCount = 5000
const minBookCount = 12
const maxBookCount = 10_000
const targetSeries = '大容量サンプル'
const targetUploadedAt = '2025-12-01T00:00:00.000Z'
const authorCount = 852

// Series sizes repeat in this order: a few large series among many small ones.
const seriesSizes = [1, 2, 3, 3, 4, 2, 1, 6, 3, 14, 2, 5, 1, 3, 8, 2, 4, 61]

// 8x8 baseline JPEG. Decoders ignore bytes after the end marker, so each page
// pads this image to the requested size.
const baseJpegBase64 =
	'/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCOALqG/9k='
const entryDate = new Date(Date.UTC(2024, 0, 1))

const containerXml =
	'<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'

const sha256Hex = async (bytes: Uint8Array<ArrayBuffer>) =>
	Array.from(
		new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
		(byte) => byte.toString(16).padStart(2, '0'),
	).join('')

// Rejects anything but an integer from 12 to 10,000, so the catalog stays under the server limit.
export const parseBookCount = (value: string | undefined) => {
	if (value === undefined) return defaultBookCount
	const count = Number(value)
	if (!/^\d+$/.test(value) || count < minBookCount || count > maxBookCount)
		throw new Error(
			`PERF_BOOKS must be an integer from ${minBookCount} to ${maxBookCount}, got ${value}`,
		)
	return count
}

const pad = (value: number) => String(value).padStart(2, '0')
const pageNumber = (index: number) => String(index + 1).padStart(4, '0')

// Page 1 is centered, then pages alternate right and left.
const spreadProperty = (index: number) => {
	if (index === 0) return ' properties="rendition:page-spread-center"'
	return index % 2 === 1
		? ' properties="page-spread-right"'
		: ' properties="page-spread-left"'
}

const packageXml = (pages: number) => {
	const numbers = Array.from({ length: pages }, (_, index) => pageNumber(index))
	const manifest = numbers
		.map((number, index) => {
			const cover = index === 0 ? ' properties="cover-image"' : ''
			return `<item id="p${number}" href="text/p${number}.xhtml" media-type="application/xhtml+xml"/><item id="i${number}" href="image/i${number}.jpg" media-type="image/jpeg"${cover}/>`
		})
		.join('')
	const spine = numbers
		.map(
			(number, index) =>
				`<itemref idref="p${number}"${spreadProperty(index)}/>`,
		)
		.join('')
	return `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">large-perf</dc:identifier><dc:title>${perfTargets.large.name}</dc:title><dc:language>ja</dc:language><meta property="rendition:layout">pre-paginated</meta><meta property="rendition:spread">landscape</meta></metadata><manifest>${manifest}</manifest><spine page-progression-direction="rtl">${spine}</spine></package>`
}

const pageXhtml = (number: string) =>
	`<html xmlns="http://www.w3.org/1999/xhtml"><head><meta name="viewport" content="width=1440,height=2048"/></head><body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1440" height="2048" viewBox="0 0 1440 2048"><image width="1440" height="2048" xlink:href="../image/i${number}.jpg"/></svg></body></html>`

const decodeBase64 = (value: string) =>
	Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

// Each page starts with the same JPEG, then a two-byte page tag, then padding.
// The tag keeps every page's bytes, and therefore its hash, distinct.
const pageImage = (base: Uint8Array, pageBytes: number, index: number) => {
	const bytes = new Uint8Array(pageBytes)
	bytes.set(base)
	bytes.set([index >>> 8, index & 0xff], base.length)
	bytes.fill(index & 0xff, base.length + 2)
	return bytes
}

const addPage = async (
	writer: ZipWriter<Blob>,
	base: Uint8Array,
	options: EpubOptions,
	index: number,
) => {
	const number = pageNumber(index)
	await writer.add(`text/p${number}.xhtml`, new TextReader(pageXhtml(number)))
	await writer.add(
		`image/i${number}.jpg`,
		new Uint8ArrayReader(pageImage(base, options.pageBytes, index)),
		{ level: 0 },
	)
}

// Builds a fixed-layout manga EPUB in memory. Images are stored without compression.
export const buildLargeEpub = async (options: EpubOptions = defaultEpub) => {
	const base = decodeBase64(baseJpegBase64)
	const writer = new ZipWriter(new BlobWriter(), {
		lastModDate: entryDate,
		extendedTimestamp: false,
	})
	// OCF requires `mimetype` first, stored, and without an extra field.
	await writer.add('mimetype', new TextReader('application/epub+zip'), {
		level: 0,
	})
	await writer.add('META-INF/container.xml', new TextReader(containerXml))
	await writer.add('book.opf', new TextReader(packageXml(options.pages)))
	for (let index = 0; index < options.pages; index++)
		await addPage(writer, base, options, index)
	return new Uint8Array(await (await writer.close()).arrayBuffer())
}

interface SeriesSlot {
	series: number
	volume: number
}

// Fills series in order until the count is reached.
const seriesSlots = (count: number) => {
	const slots: SeriesSlot[] = []
	for (let series = 0; slots.length < count; series++) {
		const size = seriesSizes[series % seriesSizes.length]!
		for (let volume = 1; volume <= size && slots.length < count; volume++)
			slots.push({ series: series + 1, volume })
	}
	return slots
}

const genreFor = (index: number): BookGenre => {
	if (index % 40 === 0) return 'practical'
	if (index % 20 === 0) return 'novel'
	return 'manga'
}

// Metadata only: these books have no bytes, so only the target can be opened.
const syntheticBook = async (
	{ series, volume }: SeriesSlot,
	index: number,
): Promise<CloudBook> => ({
	id: await sha256Hex(new TextEncoder().encode(`synthetic-${index}`)),
	name: `${pad(volume)}_シリーズ${series}.epub`,
	nameKana: `${pad(volume)}_しりーず${series}`,
	format: 'epub',
	size: (50 + (index % 50)) * 1024 * 1024,
	series: `シリーズ${series}`,
	seriesKana: `しりーず${series}`,
	author: `著者${(series % authorCount) + 1}`,
	uploadedAt: new Date(Date.UTC(2020, 0, 1) + index * 3_600_000).toISOString(),
	genre: genreFor(index),
})

// The target is the only book with bytes. Its size and id come from the bytes.
export const buildLargeLibrary = async ({
	count,
	epub = defaultEpub,
}: {
	count: number
	epub?: EpubOptions
}): Promise<MockLibrary> => {
	const bytes = await buildLargeEpub(epub)
	const id = await sha256Hex(bytes)
	const target: CloudBook = {
		id,
		name: perfTargets.large.name,
		format: 'epub',
		size: bytes.byteLength,
		series: targetSeries,
		seriesKana: 'だいようりょうさんぷる',
		nameKana: 'だいようりょうさんぷる',
		author: '大容量作者',
		uploadedAt: targetUploadedAt,
		genre: 'manga',
	}
	const synthetic = await Promise.all(
		seriesSlots(count - 1).map((slot, index) => syntheticBook(slot, index)),
	)
	const file: MockFile = { body: bytes, contentType: 'application/epub+zip' }
	return {
		books: [...synthetic, target],
		files: new Map([[id, file]]),
	}
}
