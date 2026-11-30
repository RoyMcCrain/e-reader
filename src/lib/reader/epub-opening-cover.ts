import type { EpubBook } from 'foliate-js/epub.js'

const MIB = 1024 * 1024
const MAX_COVER_BYTES = 2 * MIB
const MAX_MARKUP_BYTES = 2 * MIB
const LOCAL_ORIGIN = 'https://epub.invalid'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const RASTER_TYPES = new Set([
	'image/jpeg',
	'image/png',
	'image/webp',
	'image/gif',
])
const MARKUP_MIME: Partial<Record<string, DOMParserSupportedType>> = {
	html: 'text/html',
	htm: 'text/html',
	xhtml: 'application/xhtml+xml',
	svg: 'image/svg+xml',
}

export interface BookLoader {
	loadText: (path: string) => Promise<string | null> | null
	loadBlob: (path: string) => Promise<Blob | null> | null
	getSize: (path: string) => number
}

export interface OpeningCover {
	element: HTMLImageElement
	dispose: () => void
}

/** Resolves an href against a base archive path; undefined for external or same-document refs. */
export const archivePath = (href: string, base = ''): string | undefined => {
	const ref = href.replace(/[?#].*$/s, '')
	if (!ref || ref.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(ref))
		return undefined
	try {
		const url = new URL(ref, new URL(base, `${LOCAL_ORIGIN}/`))
		if (url.origin !== LOCAL_ORIGIN) return undefined
		return decodeURIComponent(url.pathname.slice(1))
	} catch {
		return undefined
	}
}

const markupMime = (path: string) =>
	MARKUP_MIME[/\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '']

const imageTarget = (element: Element, base: string) =>
	archivePath(
		element.getAttribute('src') ??
			element.getAttribute('href') ??
			element.getAttributeNS(XLINK_NS, 'href') ??
			'',
		base,
	)

/** Parses markup inertly; undefined when the document is unsafe or malformed. */
const parseMarkup = (text: string, mime: DOMParserSupportedType) => {
	if (/<!ENTITY/i.test(text) || /<!DOCTYPE[^>]*\[/i.test(text)) return undefined
	const source = text.replace(/<!DOCTYPE[^>]*>/i, '')
	if (mime === 'text/html') {
		// Template contents don't load images or frames from book markup.
		const template = document.createElement('template')
		template.innerHTML = source
		return template.content
	}
	const doc = new DOMParser().parseFromString(source, mime)
	return doc.querySelector('parsererror') ? undefined : doc
}

/** True only when the section is readable and has no image pointing at the cover. */
const sectionAllowsCover = async (
	path: string,
	mime: DOMParserSupportedType,
	loader: BookLoader,
	coverPath: string,
	signal: AbortSignal,
) => {
	const text = await loader.loadText(path)
	if (signal.aborted || text === null) return false
	const doc = parseMarkup(text, mime)
	if (!doc) return false
	return ![...doc.querySelectorAll('img, image')].some(
		(element) => imageTarget(element, path) === coverPath,
	)
}

/** Every spine document must be markup we can inspect, within the aggregate byte cap. */
type MarkupEntry = { path: string; mime: DOMParserSupportedType }
const markupSpine = (
	paths: string[],
	loader: BookLoader,
): MarkupEntry[] | undefined => {
	const markup: MarkupEntry[] = []
	for (const path of paths) {
		const mime = markupMime(path)
		if (!mime) return undefined
		markup.push({ path, mime })
	}
	const total = markup.reduce((sum, { path }) => sum + loader.getSize(path), 0)
	return total <= MAX_MARKUP_BYTES ? markup : undefined
}

const spineIsClear = async (
	paths: string[],
	coverPath: string,
	loader: BookLoader,
	signal: AbortSignal,
) => {
	const markup = markupSpine(paths, loader)
	if (!markup) return false
	for (const { path, mime } of markup) {
		if (!(await sectionAllowsCover(path, mime, loader, coverPath, signal)))
			return false
	}
	return true
}

const coverLandmarkTargets = (book: EpubBook) =>
	(book.landmarks ?? [])
		.filter((landmark) => landmark.type?.includes('cover'))
		.map((landmark) => archivePath(landmark.href))

/** Fails safe: any unresolved target or unreadable spine document suppresses the cover. */
const offersCover = async (
	book: EpubBook,
	loader: BookLoader,
	coverPath: string,
	signal: AbortSignal,
) => {
	const resolved = book.sections.map((section) => archivePath(section.id))
	const paths = resolved.filter((path): path is string => path !== undefined)
	if (paths.length !== resolved.length) return false
	const spine = new Set(paths)
	if (spine.has(coverPath)) return false
	const landmarks = coverLandmarkTargets(book)
	if (landmarks.some((target) => target === undefined || spine.has(target)))
		return false
	return spineIsClear(paths, coverPath, loader, signal)
}

const declaredCover = (book: EpubBook) => {
	const cover = book.resources?.cover
	if (!cover || !RASTER_TYPES.has(cover.mediaType)) return undefined
	const path = archivePath(cover.href)
	return path ? { path, mediaType: cover.mediaType } : undefined
}

const readCover = async (
	book: EpubBook,
	loader: BookLoader,
	signal: AbortSignal,
): Promise<Blob | undefined> => {
	const cover = declaredCover(book)
	if (!cover || loader.getSize(cover.path) > MAX_COVER_BYTES) return undefined
	if (!(await offersCover(book, loader, cover.path, signal))) return undefined
	if (signal.aborted) return undefined
	const data = await loader.loadBlob(cover.path)
	if (!data || data.size > MAX_COVER_BYTES || signal.aborted) return undefined
	return new Blob([data], { type: cover.mediaType })
}

const disposable = (element: HTMLImageElement, url: string): OpeningCover => {
	let disposed = false
	return {
		element,
		dispose: () => {
			if (disposed) return
			disposed = true
			URL.revokeObjectURL(url)
			element.remove()
		},
	}
}

const decodedCover = async (data: Blob) => {
	const url = URL.createObjectURL(data)
	const element = document.createElement('img')
	const cover = disposable(element, url)
	try {
		element.alt = '表紙'
		element.draggable = false
		element.setAttribute('data-reader-opening-cover', '')
		element.src = url
		await element.decode()
		return cover
	} catch {
		cover.dispose()
		return undefined
	}
}

/** Builds an unmounted opening-cover image, or undefined when the cover is absent, unsafe, or unavailable. */
export const createOpeningCover = async (
	book: EpubBook,
	loader: BookLoader,
	signal: AbortSignal,
): Promise<OpeningCover | undefined> => {
	try {
		if (signal.aborted) return undefined
		const data = await readCover(book, loader, signal)
		if (!data || signal.aborted) return undefined
		const cover = await decodedCover(data)
		if (!cover) return undefined
		if (signal.aborted) {
			cover.dispose()
			return undefined
		}
		return cover
	} catch {
		return undefined
	}
}
