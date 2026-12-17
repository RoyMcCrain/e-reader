import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
	Uint8ArrayReader,
	Uint8ArrayWriter,
	ZipReader,
	ZipWriter,
	type FileEntry,
} from '@zip.js/zip.js'
import { describe, expect, test } from 'vite-plus/test'

import { extractCover } from '#server/cover.ts'
import { fixImageEpub } from '#tools/fix-image-epub.ts'

const text = (value: string) => new TextEncoder().encode(value)
const ascii = (value: string) => Array.from(text(value))

const jpeg = (width: number, height: number) =>
	Uint8Array.from([
		0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xc0, 0, 0x11, 8,
		height >> 8, height & 0xff, width >> 8, width & 0xff, 3,
		0, 0, 0, 0, 0, 0, 0, 0, 0,
	]) // prettier-ignore

const png = (width: number, height: number) =>
	Uint8Array.from([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0, 0, 0, 0x0d, ...ascii('IHDR'),
		0, 0, width >> 8, width & 0xff,
		0, 0, height >> 8, height & 0xff,
		8, 6, 0, 0, 0,
	]) // prettier-ignore

const zipOf = async (files: Record<string, Uint8Array>) => {
	const writer = new ZipWriter(new Uint8ArrayWriter())
	for (const [name, bytes] of Object.entries(files))
		await writer.add(name, new Uint8ArrayReader(bytes), { level: 0 })
	return writer.close()
}

const readZip = async (bytes: Uint8Array) => {
	const reader = new ZipReader(new Uint8ArrayReader(bytes))
	const entries = (await reader.getEntries()).filter(
		(entry): entry is FileEntry => !entry.directory,
	)
	return Promise.all(
		entries.map(async (entry) => ({
			name: entry.filename,
			method: entry.compressionMethod,
			data: await entry.getData(new Uint8ArrayWriter()),
		})),
	)
}

type ZipFiles = Awaited<ReturnType<typeof readZip>>

const fileOf = (files: ZipFiles, name: string) => {
	const file = files.find((candidate) => candidate.name === name)
	if (!file) throw new Error(`missing ${name}`)
	return file.data
}

const textOf = (files: ZipFiles, name: string) =>
	new TextDecoder().decode(fileOf(files, name))

const attr = (source: string, name: string) =>
	new RegExp(`\\b${name}="([^"]*)"`).exec(source)?.[1]

const cover = jpeg(800, 1200)
const second = jpeg(780, 1100)
const chapter = png(790, 1150)

const sourceOpf = `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">calibre-id</dc:identifier>
<dc:title id="t">Sample &amp; Book</dc:title>
<meta refines="#t" property="file-as">Sample Book</meta>
<dc:creator id="c1">Yamada Taro</dc:creator>
<meta refines="#c1" property="file-as">Yamada, Taro</meta>
<dc:publisher>Kobo Press</dc:publisher>
<meta name="cover" content="img-001"/>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="kobo" href="js/kobo.js" media-type="application/javascript"/>
<item id="rights" href="rights.xml" media-type="application/xml"/>
<item id="img-001" href="images/001.jpg" media-type="image/jpeg"/>
<item id="img-002" href="images/002.jpg" media-type="image/jpeg"/>
<item id="img-003" href="images/ch%202.png" media-type="image/png"/>
</manifest>
<spine toc="ncx" page-progression-direction="rtl">
<itemref idref="img-001" properties="page-spread-right"/>
<itemref idref="img-002" properties="page-spread-left" linear="no"/>
<itemref idref="img-003" properties="page-spread-right"/>
</spine>
</package>`

const sourceNav = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol>
<li><a href="images/001.jpg#top">Cover</a></li>
<li><a href="images/ch%202.png">Chapter 2</a></li>
</ol></nav>
</body></html>`

const imageSpineEpub = () =>
	zipOf({
		'META-INF/container.xml': text(
			'<container><rootfiles><rootfile full-path="OPS/advanced.opf" media-type="application/oebps-package+xml"/><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
		),
		'OPS/content.opf': text(sourceOpf),
		'OPS/nav.xhtml': text(sourceNav),
		'OPS/toc.ncx': text('<ncx></ncx>'),
		'OPS/js/kobo.js': text('console.log("kobo")'),
		'OPS/rights.xml': text('<rights/>'),
		'OPS/images/001.jpg': cover,
		'OPS/images/002.jpg': second,
		'OPS/images/ch 2.png': chapter,
	})

const decodeBytes = (bytes: Uint8Array, start: number, end: number) =>
	new TextDecoder().decode(bytes.slice(start, end))

const imageOpf = (manifest: string, spine: string, title = 'Book') =>
	`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title id="t">${title}</dc:title></metadata>
<manifest>${manifest}</manifest>
<spine>${spine}</spine>
</package>`

const opfEpub = (opf: string, files: Record<string, Uint8Array>) =>
	zipOf({
		'META-INF/container.xml': text(
			'<container><rootfiles><rootfile full-path="OPS/c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
		),
		'OPS/c.opf': text(opf),
		...files,
	})

const normalEpub = () =>
	zipOf({
		'META-INF/container.xml': text(
			'<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
		),
		'OEBPS/content.opf': text(
			'<package><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>',
		),
		'OEBPS/c1.xhtml': text('<html><body>text</body></html>'),
	})

describe('fixImageEpub', () => {
	test('rebuilds an image-spine book into fixed-layout EPUB 3 pages with its cover, TOC and metadata', async () => {
		const input = await imageSpineEpub()

		const result = await fixImageEpub(input, new Date('2026-12-16T00:00:00Z'))

		const files = await readZip(result.bytes)
		const opf = textOf(files, 'OPS/package.opf')
		const spine = [...opf.matchAll(/<itemref\b[^>]*>/g)].map(([tag]) => ({
			idref: attr(tag, 'idref'),
			properties: attr(tag, 'properties'),
			linear: attr(tag, 'linear'),
		}))
		expect(result).toMatchObject({ pages: 3, tocEntries: 2 })
		expect(files[0]).toMatchObject({ name: 'mimetype', method: 0 })
		expect(new TextDecoder().decode(files[0].data)).toBe('application/epub+zip')
		expect(textOf(files, 'META-INF/container.xml')).toContain(
			'full-path="OPS/package.opf"',
		)
		expect(spine).toEqual([
			{ idref: 'p0000', properties: 'rendition:page-spread-center' },
			{ idref: 'p0001', properties: 'page-spread-left', linear: 'no' },
			{ idref: 'p0002', properties: 'page-spread-right' },
		])
		expect(opf).toContain('page-progression-direction="rtl"')
		expect(opf).toContain('Sample &amp; Book')
		expect(opf).toContain('Sample Book')
		expect(opf).toContain('Yamada, Taro')
		expect(opf).toContain('Kobo Press')
		expect(opf).toContain(
			'<meta property="rendition:layout">pre-paginated</meta>',
		)
		expect(textOf(files, 'OPS/text/p0000.xhtml')).toContain(
			'<meta name="viewport" content="width=800, height=1200"/>',
		)
		expect(textOf(files, 'OPS/text/p0000.xhtml')).toContain(
			'<image width="800" height="1200" xlink:href="../images/001.jpg"/>',
		)
		expect(textOf(files, 'OPS/text/p0000.xhtml')).toContain(
			'viewBox="0 0 800 1200"',
		)
		expect(textOf(files, 'OPS/text/p0002.xhtml')).toContain(
			'xlink:href="../images/ch%202.png"',
		)
		expect(textOf(files, 'OPS/text/p0002.xhtml')).toContain(
			'viewBox="0 0 790 1150"',
		)
		expect(fileOf(files, 'OPS/images/001.jpg')).toEqual(cover)
		expect(fileOf(files, 'OPS/images/ch 2.png')).toEqual(chapter)
		expect(
			[
				...textOf(files, 'OPS/nav.xhtml').matchAll(
					/<a href="([^"]+)">([^<]+)<\/a>/g,
				),
			].map(([, href, label]) => [href, label]),
		).toEqual([
			['text/p0000.xhtml', 'Cover'],
			['text/p0002.xhtml', 'Chapter 2'],
		])
		const names = files.map((file) => file.name)
		expect(names).not.toContain('OPS/js/kobo.js')
		expect(names).not.toContain('OPS/rights.xml')
		expect(names).not.toContain('OPS/toc.ncx')
		expect(await extractCover(result.bytes, 'epub')).toEqual({
			data: cover,
			contentType: 'image/jpeg',
			ext: 'jpg',
		})
	})

	test('rejects a normal EPUB whose spine is XHTML', async () => {
		const input = await normalEpub()

		await expect(fixImageEpub(input)).rejects.toThrow(/image-spine/)
	})

	test('writes mimetype first as stored bytes with no extra field', async () => {
		const input = await imageSpineEpub()

		const result = await fixImageEpub(input)

		expect(decodeBytes(result.bytes, 30, 38)).toBe('mimetype')
		expect(decodeBytes(result.bytes, 38, 58)).toBe('application/epub+zip')
	})

	test('ignores image items hidden in XML comments', async () => {
		const input = await opfEpub(
			imageOpf(
				'<!-- <item id="x" href="x.png" media-type="image/png"/> --><item id="x" href="x.xhtml" media-type="application/xhtml+xml"/>',
				'<itemref idref="x"/>',
			),
			{},
		)

		await expect(fixImageEpub(input)).rejects.toThrow(/image-spine/)
	})

	test('emits one image item per path and reuses it for repeated pages', async () => {
		const input = await opfEpub(
			imageOpf(
				'<item id="a" href="a.jpg" media-type="image/jpeg"/>',
				'<itemref idref="a"/><itemref idref="a"/>',
			),
			{ 'OPS/a.jpg': cover },
		)

		const result = await fixImageEpub(input)

		const files = await readZip(result.bytes)
		const opf = textOf(files, 'OPS/package.opf')
		expect(result.pages).toBe(2)
		expect([...opf.matchAll(/<item\b[^>]*href="a\.jpg"/g)]).toHaveLength(1)
		expect(opf).toContain('<meta name="cover" content="i0000"/>')
		expect(textOf(files, 'OPS/text/p0000.xhtml')).toContain(
			'xlink:href="../a.jpg"',
		)
		expect(textOf(files, 'OPS/text/p0001.xhtml')).toContain(
			'xlink:href="../a.jpg"',
		)
	})

	test('converts an absolute image href relative to the OPF directory', async () => {
		const input = await opfEpub(
			imageOpf(
				'<item id="a" href="/OPS/a.jpg" media-type="image/jpeg"/>',
				'<itemref idref="a"/>',
			),
			{ 'OPS/a.jpg': cover },
		)

		const files = await readZip((await fixImageEpub(input)).bytes)

		expect(textOf(files, 'OPS/text/p0000.xhtml')).toContain(
			'xlink:href="../a.jpg"',
		)
	})

	test('decodes numeric references and keeps malformed percent escapes', async () => {
		const input = await opfEpub(
			imageOpf(
				'<item id="a" href="100%.jpg" media-type="image/jpeg"/>',
				'<itemref idref="a"/>',
				'&#x30C6;&#12473;&#x30C8;',
			),
			{ 'OPS/100%.jpg': cover },
		)

		const files = await readZip((await fixImageEpub(input)).bytes)

		expect(textOf(files, 'OPS/package.opf')).toContain('\u30c6\u30b9\u30c8')
		expect(textOf(files, 'OPS/text/p0000.xhtml')).toContain(
			'xlink:href="../100%25.jpg"',
		)
	})

	test('rejects a JPEG truncated inside its SOF header', async () => {
		const input = await opfEpub(
			imageOpf(
				'<item id="a" href="x.jpg" media-type="image/jpeg"/>',
				'<itemref idref="a"/>',
			),
			{ 'OPS/x.jpg': cover.slice(0, 12) },
		)

		await expect(fixImageEpub(input)).rejects.toThrow('cannot read pixel size')
	})
})

describe('fix:image-epub CLI', () => {
	test('refuses to overwrite an existing output file', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'fix-image-epub-'))
		try {
			const input = join(dir, 'in.epub')
			const output = join(dir, 'out.epub')
			await writeFile(input, await imageSpineEpub())
			await writeFile(output, 'keep me')
			const script = fileURLToPath(
				new URL('./fix-image-epub.ts', import.meta.url),
			)

			const run = spawnSync(process.execPath, [script, input, output], {
				encoding: 'utf8',
			})

			expect(run.error).toBeUndefined()
			expect(run.status).toBe(1)
			expect(run.stderr).toMatch(/EEXIST|already exists/)
			expect(await readFile(output, 'utf8')).toBe('keep me')
		} finally {
			await rm(dir, { recursive: true, force: true })
		}
	})

	test('writes a new output file and reports the page count', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'fix-image-epub-'))
		try {
			const input = join(dir, 'in.epub')
			const output = join(dir, 'new.epub')
			await writeFile(input, await imageSpineEpub())
			const script = fileURLToPath(
				new URL('./fix-image-epub.ts', import.meta.url),
			)

			const run = spawnSync(process.execPath, [script, input, output], {
				encoding: 'utf8',
			})

			expect(run.status).toBe(0)
			expect(JSON.parse(run.stdout)).toMatchObject({ pages: 3 })
			expect((await stat(output)).isFile()).toBe(true)
		} finally {
			await rm(dir, { recursive: true, force: true })
		}
	})
})
