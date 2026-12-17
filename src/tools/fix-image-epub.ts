import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

import {
	configure,
	Uint8ArrayReader,
	Uint8ArrayWriter,
	ZipReader,
	ZipWriter,
	type FileEntry,
} from '@zip.js/zip.js'

// The CLI runs under plain Node, where Web Workers are unavailable.
configure({ useWebWorkers: false })

interface ManifestItem {
	id: string
	href: string
	path: string
	mediaType: string
	properties: string
}

interface Page {
	item: ManifestItem
	spread: string
	nonLinear: boolean
}

interface ImageEntry {
	id: string
	item: ManifestItem
	href: string
}

interface Metadata {
	title: string
	titleFileAs: string | undefined
	creators: { name: string; fileAs: string | undefined }[]
	publisher: string | undefined
	language: string
}

interface TocEntry {
	label: string
	page: number
}

interface OutFile {
	name: string
	data: Uint8Array
	stored?: boolean
}

interface PackageInput {
	metadata: Metadata
	uid: string
	modified: string
	direction: string | undefined
	pages: Page[]
	images: ImageEntry[]
	coverId: string
}

type Files = Map<string, Uint8Array>

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const encode = (value: string) => encoder.encode(value)

const xmlEscapes: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
}
const escapeXml = (value: string) =>
	value.replace(/[&<>"]/g, (char) => xmlEscapes[char])

const xmlEntityPattern = /&(#x[\da-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g
const xmlEntities: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
}

// Surrogates and values above U+10FFFF are not characters, so the entity is kept as written.
const codePointChar = (value: number) =>
	value <= 0x10ffff && (value < 0xd800 || value > 0xdfff)
		? String.fromCodePoint(value)
		: undefined

const decodeEntity = (name: string) => {
	if (name.startsWith('#x')) return codePointChar(parseInt(name.slice(2), 16))
	if (name.startsWith('#')) return codePointChar(Number(name.slice(1)))
	return xmlEntities[name]
}

// Single-pass decoding so `&amp;lt;` becomes `&lt;`, not `<`.
const unescapeXml = (value: string) =>
	value.replace(
		xmlEntityPattern,
		(entity, name: string) => decodeEntity(name) ?? entity,
	)

const attributes = (source: string) =>
	new Map(
		[...source.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map((match) => [
			match[1],
			unescapeXml(match[3]),
		]),
	)

// Matches prefixed (`dc:title`) and bare (`title`) elements alike.
const elements = (xml: string, name: string) =>
	[
		...xml.matchAll(
			new RegExp(`<(?:[\\w-]+:)?${name}\\b([^>]*)>([^<]*)`, 'gi'),
		),
	].map((match) => ({
		attrs: attributes(match[1]),
		text: unescapeXml(match[2].trim()),
	}))

const tokensOf = (properties: string) => properties.split(/\s+/)

// Keeps a segment that is not valid percent-encoding instead of throwing.
const safeDecode = (segment: string) => {
	try {
		return decodeURIComponent(segment)
	} catch {
		return segment
	}
}

// Resolves an href against a directory, decoding %XX and collapsing `..`.
const resolvePath = (base: string, href: string) =>
	[
		...(href.startsWith('/') ? [] : base.split('/')),
		...href.split('/').map(safeDecode),
	]
		.reduce<string[]>((parts, part) => {
			if (part === '..') return parts.slice(0, -1)
			if (part === '' || part === '.') return parts
			return [...parts, part]
		}, [])
		.join('/')

const dirOf = (path: string) => path.split('/').slice(0, -1).join('/')
const inDir = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
const stripFragment = (href: string) => href.split('#')[0]

// Manifest and SVG hrefs are relative to the OPF directory, so a path outside it cannot be written.
const hrefFrom = (dir: string, path: string) => {
	const prefix = dir ? `${dir}/` : ''
	if (!path.startsWith(prefix))
		throw new Error(`${path} is outside the OPF directory ${dir}`)
	return path
		.slice(prefix.length)
		.split('/')
		.map((segment) => encodeURIComponent(segment))
		.join('/')
}

const readFiles = async (bytes: Uint8Array): Promise<Files> => {
	const entries = await new ZipReader(new Uint8ArrayReader(bytes)).getEntries()
	const files = entries.filter((entry): entry is FileEntry => !entry.directory)
	return new Map(
		await Promise.all(
			files.map(
				async (entry) =>
					[
						entry.filename,
						await entry.getData(new Uint8ArrayWriter()),
					] as const,
			),
		),
	)
}

const need = (files: Files, path: string) => {
	const bytes = files.get(path)
	if (!bytes) throw new Error(`EPUB is missing ${path}`)
	return bytes
}

// Repeats until stable: one pass can join leftovers into a new match (`<!<!---->--`).
const removeAll = (value: string, pattern: RegExp): string => {
	const next = value.replace(pattern, '')
	return next === value ? value : removeAll(next, pattern)
}

// Comments may contain markup-like text that must not be parsed as elements.
const stripComments = (xml: string) => removeAll(xml, /<!--[\s\S]*?-->/g)

const xmlOf = (files: Files, path: string) =>
	stripComments(decoder.decode(need(files, path)))

const findOpfPath = (files: Files) => {
	const container = xmlOf(files, 'META-INF/container.xml')
	const found = elements(container, 'rootfile')
		.map(({ attrs }) => attrs.get('full-path'))
		.find((path) => path !== undefined && files.has(path))
	if (found === undefined)
		throw new Error('no rootfile in container.xml exists')
	return found
}

const manifestItems = (opf: string, opfDir: string): ManifestItem[] =>
	elements(opf, 'item').map(({ attrs }) => {
		const href = attrs.get('href') ?? ''
		return {
			id: attrs.get('id') ?? '',
			href,
			path: resolvePath(opfDir, href),
			mediaType: attrs.get('media-type') ?? '',
			properties: attrs.get('properties') ?? '',
		}
	})

// An image-spine book has only image spine items. Anything else is refused so
// normal EPUBs are never rewritten.
const imageSpine = (opf: string, manifest: ManifestItem[]) => {
	const resolved = elements(opf, 'itemref').map(({ attrs }) => ({
		item: manifest.find((item) => item.id === attrs.get('idref')),
		properties: attrs.get('properties') ?? '',
		nonLinear: attrs.get('linear') === 'no',
	}))
	const isImage = (item: ManifestItem | undefined) =>
		item?.mediaType.startsWith('image/') === true
	if (resolved.length === 0 || !resolved.every((entry) => isImage(entry.item)))
		throw new Error(
			'not an image-spine EPUB: every spine item must be an image/* manifest item',
		)
	return resolved.map((entry) => ({
		...entry,
		item: entry.item as ManifestItem,
	}))
}

const readMetadata = (opf: string): Metadata => {
	const title = elements(opf, 'title')[0]
	const metas = elements(opf, 'meta')
	const fileAs = (id: string | undefined) =>
		id === undefined
			? undefined
			: metas.find(
					(meta) =>
						meta.attrs.get('refines') === `#${id}` &&
						meta.attrs.get('property') === 'file-as',
				)?.text
	return {
		title: title?.text ?? 'Untitled',
		titleFileAs: fileAs(title?.attrs.get('id')),
		creators: elements(opf, 'creator').map((creator) => ({
			name: creator.text,
			fileAs: fileAs(creator.attrs.get('id')),
		})),
		publisher: elements(opf, 'publisher')[0]?.text,
		language: elements(opf, 'language')[0]?.text || 'ja',
	}
}

const pickCover = (
	opf: string,
	manifest: ManifestItem[],
	spine: { item: ManifestItem }[],
) => {
	const coverId = elements(opf, 'meta')
		.find((meta) => meta.attrs.get('name') === 'cover')
		?.attrs.get('content')
	const isImage = (item: ManifestItem | undefined) =>
		item?.mediaType.startsWith('image/') === true
	const candidates = [
		manifest.find((item) => item.id === coverId),
		manifest.find((item) => tokensOf(item.properties).includes('cover-image')),
	]
	return candidates.find(isImage) ?? spine[0].item
}

// Exact token match, so `page-spread-center` from the original is not kept.
const spreadOf = (properties: string) =>
	tokensOf(properties).find(
		(token) => token === 'page-spread-left' || token === 'page-spread-right',
	) ?? ''

const pad = (index: number) => String(index).padStart(4, '0')
const pagePath = (index: number) => `text/p${pad(index)}.xhtml`

// One image item per path, named by its first page. The cover reuses that item
// when it is in the spine, so the ZIP does not carry it twice.
const imageEntries = (pages: Page[], cover: ManifestItem, dir: string) => {
	const images: ImageEntry[] = pages.flatMap((page, index) =>
		pages.findIndex((other) => other.item.path === page.item.path) === index
			? [
					{
						id: `i${pad(index)}`,
						item: page.item,
						href: hrefFrom(dir, page.item.path),
					},
				]
			: [],
	)
	const coverImage = images.find((image) => image.item.path === cover.path)
	if (coverImage) return { images, coverId: coverImage.id }
	return {
		images: [
			...images,
			{ id: 'cover', item: cover, href: hrefFrom(dir, cover.path) },
		],
		coverId: 'cover',
	}
}

// C4 (DHT), C8 (JPG) and CC (DAC) fall in the C0-CF range but are not frame headers.
const isSofMarker = (marker: number) =>
	marker >= 0xc0 &&
	marker <= 0xcf &&
	marker !== 0xc4 &&
	marker !== 0xc8 &&
	marker !== 0xcc
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const hasBytes = (bytes: Uint8Array, signature: number[]) =>
	signature.every((byte, index) => bytes[index] === byte)

const u16 = (bytes: Uint8Array, offset: number) =>
	(bytes[offset] << 8) | bytes[offset + 1]
const u32 = (bytes: Uint8Array, offset: number) =>
	u16(bytes, offset) * 0x10000 + u16(bytes, offset + 2)

const isStandaloneMarker = (marker: number) =>
	marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)

const nextMarkerOffset = (bytes: Uint8Array, offset: number) => {
	const marker = bytes[offset + 1]
	if (marker === 0xff) return offset + 1
	if (isStandaloneMarker(marker)) return offset + 2
	return offset + 2 + u16(bytes, offset + 2)
}

// The SOF segment must lie fully inside the file before its size is read.
const sofSize = (bytes: Uint8Array, offset: number) => {
	const end = offset + 2 + u16(bytes, offset + 2)
	if (end > bytes.length || end < offset + 9) return undefined
	return { height: u16(bytes, offset + 5), width: u16(bytes, offset + 7) }
}

const jpegSize = (bytes: Uint8Array) => {
	let offset = 2
	while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
		if (isSofMarker(bytes[offset + 1])) return sofSize(bytes, offset)
		offset = nextMarkerOffset(bytes, offset)
	}
	return undefined
}

const pngSize = (bytes: Uint8Array) => {
	if (bytes.length < 24) return undefined
	return { width: u32(bytes, 16), height: u32(bytes, 20) }
}

const readPixelSize = (bytes: Uint8Array) => {
	if (hasBytes(bytes, [0xff, 0xd8])) return jpegSize(bytes)
	if (hasBytes(bytes, pngSignature)) return pngSize(bytes)
	return undefined
}

const isPixelCount = (value: number) => Number.isInteger(value) && value > 0

const pixelSize = (bytes: Uint8Array, path: string) => {
	const size = readPixelSize(bytes)
	if (!size || !isPixelCount(size.width) || !isPixelCount(size.height))
		throw new Error(`cannot read pixel size of ${path}`)
	return size
}

const stripTags = (html: string) =>
	unescapeXml(removeAll(html, /<[^>]+>/g).trim())

const navLinks = (files: Files, manifest: ManifestItem[]) => {
	const nav = manifest.find((item) => tokensOf(item.properties).includes('nav'))
	if (!nav) return []
	const xml = xmlOf(files, nav.path)
	return [...xml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
		.map((match) => ({
			href: attributes(match[1]).get('href') ?? '',
			label: stripTags(match[2]),
		}))
		.filter((link) => link.href !== '')
		.map((link) => ({
			target: resolvePath(dirOf(nav.path), stripFragment(link.href)),
			label: link.label,
		}))
}

const ncxLinks = (files: Files, manifest: ManifestItem[]) => {
	const ncx = manifest.find(
		(item) => item.mediaType === 'application/x-dtbncx+xml',
	)
	if (!ncx) return []
	const xml = xmlOf(files, ncx.path)
	return [
		...xml.matchAll(
			/<navLabel>\s*<text>([^<]*)<\/text>\s*<\/navLabel>\s*<content\b([^>]*)>/gi,
		),
	].map((match) => ({
		target: resolvePath(
			dirOf(ncx.path),
			stripFragment(attributes(match[2]).get('src') ?? ''),
		),
		label: stripTags(match[1]),
	}))
}

// The nav document wins; the NCX is consulted only when the nav has no links.
const tocEntries = (files: Files, manifest: ManifestItem[], pages: Page[]) => {
	const navSources = navLinks(files, manifest)
	const sources = navSources.length > 0 ? navSources : ncxLinks(files, manifest)
	return sources.flatMap((source) => {
		const page = pages.findIndex((entry) => entry.item.path === source.target)
		return page < 0 ? [] : [{ label: source.label, page }]
	})
}

const withFallback = (toc: TocEntry[], title: string) =>
	toc.length > 0 ? toc : [{ label: title, page: 0 }]

const containerXml = (opfPath: string) =>
	`<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="${escapeXml(opfPath)}" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>
`

const creatorXml = (creator: Metadata['creators'][number], index: number) => {
	const id = `creator-${index}`
	const fileAs = creator.fileAs
		? `\n<meta refines="#${id}" property="file-as">${escapeXml(creator.fileAs)}</meta>`
		: ''
	return `<dc:creator id="${id}">${escapeXml(creator.name)}</dc:creator>
<meta refines="#${id}" property="role" scheme="marc:relators">aut</meta>${fileAs}`
}

const metadataXml = (input: PackageInput) => {
	const { metadata } = input
	const titleFileAs = metadata.titleFileAs
		? `\n<meta refines="#title" property="file-as">${escapeXml(metadata.titleFileAs)}</meta>`
		: ''
	const publisher = metadata.publisher
		? `\n<dc:publisher>${escapeXml(metadata.publisher)}</dc:publisher>`
		: ''
	return `<dc:identifier id="uid">${escapeXml(input.uid)}</dc:identifier>
<dc:title id="title">${escapeXml(metadata.title)}</dc:title>${titleFileAs}
${metadata.creators.map(creatorXml).join('\n')}${publisher}
<dc:language>${escapeXml(metadata.language)}</dc:language>
<meta property="dcterms:modified">${input.modified}</meta>
<meta property="rendition:layout">pre-paginated</meta>
<meta property="rendition:spread">landscape</meta>
<meta name="cover" content="${input.coverId}"/>`
}

const imageItemXml = (image: ImageEntry, coverId: string) => {
	const properties = image.id === coverId ? ' properties="cover-image"' : ''
	return `<item id="${image.id}" href="${escapeXml(image.href)}" media-type="${escapeXml(image.item.mediaType)}"${properties}/>`
}

const manifestXml = (input: PackageInput) =>
	[
		'<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
		...input.images.map((image) => imageItemXml(image, input.coverId)),
		...input.pages.map(
			(_, index) =>
				`<item id="p${pad(index)}" href="${pagePath(index)}" media-type="application/xhtml+xml" properties="svg"/>`,
		),
	].join('\n')

const spineXml = (pages: Page[]) =>
	pages
		.map((page, index) => {
			const properties =
				index === 0 ? 'rendition:page-spread-center' : page.spread
			const attr = properties ? ` properties="${properties}"` : ''
			const linear = page.nonLinear ? ' linear="no"' : ''
			return `<itemref idref="p${pad(index)}"${attr}${linear}/>`
		})
		.join('\n')

const packageOpf = (input: PackageInput) => {
	const direction = input.direction
		? ` page-progression-direction="${escapeXml(input.direction)}"`
		: ''
	return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${metadataXml(input)}
</metadata>
<manifest>
${manifestXml(input)}
</manifest>
<spine${direction}>
${spineXml(input.pages)}
</spine>
</package>
`
}

const navXhtml = (
	title: string,
	toc: TocEntry[],
) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
<meta charset="utf-8"/>
<title>${escapeXml(title)}</title>
</head>
<body>
<nav epub:type="toc" id="toc">
<ol>
${toc.map((entry) => `<li><a href="${pagePath(entry.page)}">${escapeXml(entry.label)}</a></li>`).join('\n')}
</ol>
</nav>
</body>
</html>
`

const pageXhtml = (input: {
	title: string
	href: string
	width: number
	height: number
}) => {
	const { width, height } = input
	return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">
<head>
<meta charset="utf-8"/>
<title>${escapeXml(input.title)}</title>
<meta name="viewport" content="width=${width}, height=${height}"/>
<style>body { margin: 0; }</style>
</head>
<body>
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="0 0 ${width} ${height}" width="100%" height="100%"><image width="${width}" height="${height}" xlink:href="${escapeXml(`../${input.href}`)}"/></svg>
</body>
</html>
`
}

const pageOutputs = (input: {
	pages: Page[]
	files: Files
	title: string
	dir: string
}) =>
	input.pages.map((page, index) => {
		const { width, height } = pixelSize(
			need(input.files, page.item.path),
			page.item.path,
		)
		const xhtml = pageXhtml({
			title: input.title,
			href: hrefFrom(input.dir, page.item.path),
			width,
			height,
		})
		return { name: inDir(input.dir, pagePath(index)), data: encode(xhtml) }
	})

// A page and the cover can share one image, but the ZIP must hold it once.
const imageOutputs = (images: ImageEntry[], files: Files): OutFile[] =>
	[
		...new Map(images.map(({ item }) => [item.path, item] as const)).values(),
	].map((item) => ({
		name: item.path,
		data: need(files, item.path),
		stored: true,
	}))

// Stored entries use no data descriptor and no extended timestamp, so the
// `mimetype` local header keeps the fixed layout OCF readers expect.
const writeZip = async (outputs: OutFile[]) => {
	const writer = new ZipWriter(new Uint8ArrayWriter())
	for (const file of outputs)
		await writer.add(file.name, new Uint8ArrayReader(file.data), {
			extendedTimestamp: false,
			dataDescriptor: false,
			...(file.stored ? { level: 0 } : {}),
		})
	return writer.close()
}

const packageInputOf = (
	input: {
		metadata: Metadata
		opf: string
		manifest: ManifestItem[]
		dir: string
	},
	pages: Page[],
	now: Date,
) => {
	const cover = pickCover(input.opf, input.manifest, pages)
	const { images, coverId } = imageEntries(pages, cover, input.dir)
	return {
		metadata: input.metadata,
		uid: `urn:uuid:${randomUUID()}`,
		modified: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
		direction: elements(input.opf, 'spine')[0]?.attrs.get(
			'page-progression-direction',
		),
		pages,
		images,
		coverId,
	}
}

export const fixImageEpub = async (input: Uint8Array, now = new Date()) => {
	const files = await readFiles(input)
	const opfPath = findOpfPath(files)
	const opfDir = dirOf(opfPath)
	const opf = xmlOf(files, opfPath)
	const manifest = manifestItems(opf, opfDir)
	const pages: Page[] = imageSpine(opf, manifest).map((entry) => ({
		item: entry.item,
		spread: spreadOf(entry.properties),
		nonLinear: entry.nonLinear,
	}))
	const metadata = readMetadata(opf)
	const packageInput = packageInputOf(
		{ metadata, opf, manifest, dir: opfDir },
		pages,
		now,
	)
	const toc = withFallback(tocEntries(files, manifest, pages), metadata.title)
	const outputs: OutFile[] = [
		{ name: 'mimetype', data: encode('application/epub+zip'), stored: true },
		{
			name: 'META-INF/container.xml',
			data: encode(containerXml(inDir(opfDir, 'package.opf'))),
		},
		{
			name: inDir(opfDir, 'package.opf'),
			data: encode(packageOpf(packageInput)),
		},
		{
			name: inDir(opfDir, 'nav.xhtml'),
			data: encode(navXhtml(metadata.title, toc)),
		},
		...pageOutputs({
			pages,
			files,
			title: metadata.title,
			dir: opfDir,
		}),
		...imageOutputs(packageInput.images, files),
	]
	return {
		bytes: await writeZip(outputs),
		pages: pages.length,
		tocEntries: toc.length,
	}
}

const usage = 'usage: fix-image-epub <input.epub> <output.epub>'

// `wx` makes the write fail instead of overwriting an existing output file.
const runCli = async (args: string[]) => {
	const [input, output] = args
	if (!input || !output) {
		console.error(usage)
		process.exitCode = 1
		return
	}
	try {
		const result = await fixImageEpub(await readFile(input))
		await writeFile(output, result.bytes, { flag: 'wx' })
		console.log(
			JSON.stringify({
				pages: result.pages,
				tocEntries: result.tocEntries,
				size: result.bytes.byteLength,
			}),
		)
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error))
		process.exitCode = 1
	}
}

if (import.meta.main) await runCli(process.argv.slice(2))
