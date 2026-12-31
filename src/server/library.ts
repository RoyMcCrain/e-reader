import type { D1Database, ImagesBinding } from '@cloudflare/workers-types'

import { validBookId } from '#lib/book-id.ts'
import { validBookFormat } from '#lib/library/book-format.ts'
import { filenamePattern } from '#lib/library/file-name.ts'
import { parseBookGenre } from '#lib/library/genres.ts'
import {
	parseAuthorList,
	parseAuthorName,
	parseKana,
	validBookMetadata,
} from '#lib/library/metadata.ts'
import type { LibraryResponse, CloudBook } from '#lib/library/types'
import { verifiedSubject, type AccessEnv } from '#server/access.ts'
import { extractCover, type CoverImage } from '#server/cover.ts'
import { handleBookEdit } from '#server/library-edits-route.ts'
import { overlayEdits, readEditSnapshot } from '#server/library-edits.ts'

interface StoredObject {
	body: ReadableStream<Uint8Array> | null
	size: number
	etag?: string
	customMetadata?: Record<string, string>
}

interface R2PutOptionsLike {
	customMetadata?: Record<string, string>
}

interface R2BucketLike {
	get(key: string): Promise<(StoredObject & { text(): Promise<string> }) | null>
	head(key: string): Promise<Pick<StoredObject, 'size' | 'etag'> | null>
	put(
		key: string,
		value: Uint8Array,
		options?: R2PutOptionsLike,
	): Promise<unknown>
}

export interface LibraryEnv extends AccessEnv {
	BOOKS: R2BucketLike
	DB?: D1Database
	IMAGES?: ImagesBinding
}

const baseHeaders = {
	'Cache-Control': 'private, no-store',
	'X-Content-Type-Options': 'nosniff',
}
const bookAssetPattern = /^\/api\/books\/([a-f0-9]{64})(\/cover)?$/
const coverSizeLimit = 524_288
const coverThumbnailWidths = [240, 320, 400] as const
const defaultCoverThumbnailWidth = 400
const coverThumbnailQuality = 80
const coverThumbnailKey = (id: string, width: number) =>
	width === defaultCoverThumbnailWidth
		? `cover-thumbnails/${id}.webp`
		: `cover-thumbnails/${width}/${id}.webp`
const thumbnailSourceEtagMetadata = 'source-etag'
// Generation reads the whole book into memory, so larger books are not eligible.
const generationSizeLimit = 33_554_432
const storedCoverKinds = [
	{ ext: 'webp', contentType: 'image/webp' },
	{ ext: 'jpg', contentType: 'image/jpeg' },
	{ ext: 'png', contentType: 'image/png' },
] as const

// Opaque per-session fingerprint: a SHA-256 of the verified assertion, never the token or identity.
const sessionHeader = 'X-Library-Session'
export const sessionExpiresHeader = 'X-Session-Expires'
const sessionStamp = async (token: string) => {
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(token),
	)
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('')
}

const response = (
	body: BodyInit | null,
	status: number,
	headers: Record<string, string> = {},
) => new Response(body, { status, headers: { ...baseHeaders, ...headers } })

const validIdentity = (book: Record<string, unknown>) =>
	validBookId(book.id) && validBookFormat(book.format)

const validName = (book: Record<string, unknown>) =>
	typeof book.name === 'string' &&
	filenamePattern.test(book.name) &&
	// oxlint-disable-next-line no-control-regex
	!/[\u0000-\u001f\u007f]/u.test(book.name) &&
	validBookFormat(book.format) &&
	book.name.toLowerCase().endsWith(`.${book.format}`)

const validSize = (size: unknown) =>
	typeof size === 'number' && Number.isSafeInteger(size) && size > 0

type ManifestBook = Omit<
	CloudBook,
	'author' | 'authors' | 'genre' | 'nameKana' | 'seriesKana'
> & {
	author?: unknown
	authors?: unknown
	genre?: unknown
	nameKana?: unknown
	seriesKana?: unknown
}

const validBook = (value: unknown): value is ManifestBook => {
	if (!value || typeof value !== 'object') return false
	const book = value as Record<string, unknown>
	return (
		validIdentity(book) &&
		validName(book) &&
		validSize(book.size) &&
		validBookMetadata(book)
	)
}

// Each invalid reading is dropped on its own; the book and its other fields stay.
const readingFields = (book: ManifestBook) => {
	const nameKana = parseKana(book.nameKana)
	const seriesKana = parseKana(book.seriesKana)
	return {
		...(nameKana === undefined ? {} : { nameKana }),
		...(seriesKana === undefined ? {} : { seriesKana }),
	}
}

// Unsupported genres are dropped here; the book itself stays listed.
const toPublicBook = (book: ManifestBook): CloudBook => {
	const {
		id,
		name,
		format,
		size,
		series,
		uploadedAt,
		hasCover,
		author,
		authors,
		genre,
	} = book
	const authorName = parseAuthorName(author)
	const authorNames = parseAuthorList(authors)
	const bookGenre = parseBookGenre(genre)
	return {
		id,
		name,
		format,
		size,
		...(series === undefined ? {} : { series: series.trim() }),
		...(uploadedAt === undefined ? {} : { uploadedAt }),
		...(hasCover === undefined ? {} : { hasCover }),
		...(authorName === undefined ? {} : { author: authorName }),
		...(authorNames.length === 0 ? {} : { authors: authorNames }),
		...(bookGenre === undefined ? {} : { genre: bookGenre }),
		...readingFields(book),
	}
}

const parseManifest = (text: string): LibraryResponse | null => {
	const manifest: unknown = JSON.parse(text)
	if (!manifest || typeof manifest !== 'object') return null
	const books = (manifest as { books?: unknown }).books
	if (!Array.isArray(books) || books.length > 10_000 || !books.every(validBook))
		return null
	const ids = books.map((book) => book.id)
	return new Set(ids).size === books.length
		? { books: books.map(toPublicBook) }
		: null
}

// Workers commonly serve many covers and downloads from one isolate; keep only the
// latest R2 object version, keyed by the validator R2 already provides.
let manifestCache: { key: string; manifest: LibraryResponse | null } | undefined

type ManifestRead = {
	key: string | undefined
	manifest: LibraryResponse | null
}

const readManifestDetails = async (
	bucket: R2BucketLike,
): Promise<ManifestRead> => {
	const object = await bucket.get('library.json')
	if (!object) return { key: 'missing', manifest: { books: [] } }
	const key = object.etag ? `${object.etag}:${object.size}` : undefined
	if (!Number.isSafeInteger(object.size) || object.size > 4 * 1024 * 1024)
		return { key, manifest: null }
	if (key !== undefined && manifestCache?.key === key) {
		const cached = manifestCache.manifest
		await object.body?.cancel().catch(() => undefined)
		return { key, manifest: cached }
	}
	try {
		const manifest = parseManifest(await object.text())
		if (key !== undefined) manifestCache = { key, manifest }
		return { key, manifest }
	} catch {
		return { key, manifest: null }
	}
}

const readManifest = async (
	bucket: R2BucketLike,
): Promise<LibraryResponse | null> =>
	(await readManifestDetails(bucket)).manifest

const encodedFilename = (name: string) =>
	encodeURIComponent(name).replace(
		/[!'()*]/g,
		(character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
	)

const downloadBook = async (bucket: R2BucketLike, book: CloudBook) => {
	const object = await bucket.get(`books/${book.id}.${book.format}`)
	if (!object?.body) return response('Not found', 404)
	return response(object.body, 200, {
		'Content-Type':
			book.format === 'epub' ? 'application/epub+zip' : 'application/zip',
		'Content-Disposition': `attachment; filename*=UTF-8''${encodedFilename(book.name)}`,
		'Content-Length': String(object.size),
	})
}

const coverHeaders = (size: number, contentType: string) => ({
	'Content-Type': contentType,
	'Content-Length': String(size),
	'Cross-Origin-Resource-Policy': 'same-origin',
	'Content-Security-Policy': "default-src 'none'; sandbox",
})

const validCoverSize = (size: number) =>
	Number.isSafeInteger(size) && size >= 1 && size <= coverSizeLimit

type CoverObject = StoredObject & { body: ReadableStream<Uint8Array> }

// Reads a cover only when its declared size is in range; otherwise cancels it.
const coverObject = async (
	bucket: R2BucketLike,
	key: string,
): Promise<CoverObject | undefined> => {
	const object = await bucket.get(key)
	if (!object?.body) return undefined
	if (!validCoverSize(object.size)) {
		await object.body.cancel().catch(() => undefined)
		return undefined
	}
	return object as CoverObject
}

const readObjectData = async (object: CoverObject) =>
	new Uint8Array(await new Response(object.body).arrayBuffer())

const readCoverObject = async (bucket: R2BucketLike, key: string) => {
	const object = await coverObject(bucket, key)
	return object ? readObjectData(object) : undefined
}

const ascii = (data: Uint8Array, start: number) =>
	String.fromCharCode(...data.subarray(start, start + 4))

// Manual covers are only checked for the WebP signature; generated ones are trusted.
const isWebpBytes = (data: Uint8Array) =>
	ascii(data, 0) === 'RIFF' && ascii(data, 8) === 'WEBP'

const storedCover = async (bucket: R2BucketLike, id: string) => {
	for (const kind of storedCoverKinds) {
		const data = await readCoverObject(bucket, `covers/${id}.${kind.ext}`)
		if (!data) continue
		if (kind.ext !== 'webp' || isWebpBytes(data))
			return { data, contentType: kind.contentType, ext: kind.ext }
	}
	return undefined
}

const readBookForCover = async (bucket: R2BucketLike, book: CloudBook) => {
	const object = await bucket.get(`books/${book.id}.${book.format}`)
	if (!object?.body) return undefined
	if (
		!Number.isSafeInteger(object.size) ||
		object.size < 1 ||
		object.size > generationSizeLimit
	) {
		await object.body.cancel().catch(() => undefined)
		return undefined
	}
	return new Uint8Array(await new Response(object.body).arrayBuffer())
}

const objectEtag = (value: unknown) =>
	value &&
	typeof value === 'object' &&
	'etag' in value &&
	typeof value.etag === 'string'
		? value.etag
		: undefined

// Best-effort save: a failed write must not block serving the extracted cover.
// The manifest is never rewritten; it is owner-managed configuration.
const saveGeneratedCover = async (
	bucket: R2BucketLike,
	id: string,
	cover: CoverImage,
) => {
	if (!validCoverSize(cover.data.byteLength)) return undefined
	if (cover.ext === 'webp') {
		// Never overwrite an owner-placed webp, even when it fails the signature check.
		const existing = await bucket.get(`covers/${id}.webp`)
		if (existing?.body) {
			await existing.body.cancel().catch(() => undefined)
			return undefined
		}
	}
	return bucket
		.put(`covers/${id}.${cover.ext}`, cover.data)
		.then(objectEtag)
		.catch(() => undefined)
}

const generateCover = async (bucket: R2BucketLike, book: CloudBook) => {
	const bytes = await readBookForCover(bucket, book)
	if (!bytes) return undefined
	const cover = await extractCover(bytes, book.format)
	if (!cover) return undefined
	const sourceEtag = await saveGeneratedCover(bucket, book.id, cover)
	return { ...cover, sourceEtag }
}

const serveCoverImage = (cover: {
	data: Uint8Array<ArrayBuffer>
	contentType: string
}) =>
	response(
		cover.data,
		200,
		coverHeaders(cover.data.byteLength, cover.contentType),
	)

// Marked covers stream straight from R2 as before; only the size is checked.
const serveMarkedCover = async (bucket: R2BucketLike, book: CloudBook) => {
	const object = await bucket.get(`covers/${book.id}.webp`)
	if (!object?.body) return response('Not found', 404)
	if (!validCoverSize(object.size)) {
		await object.body.cancel().catch(() => undefined)
		return response('Not found', 404)
	}
	return response(object.body, 200, coverHeaders(object.size, 'image/webp'))
}

const resizeCover = async (
	images: ImagesBinding,
	cover: CoverImage,
	width: number,
) => {
	try {
		const body = new Response(cover.data).body
		if (!body) return undefined
		const transformed = await images
			// The DOM and Workers stream types differ only in TypeScript's BYOB reader surface.
			.input(body as unknown as Parameters<ImagesBinding['input']>[0])
			.transform({ width, fit: 'scale-down' })
			.output({ format: 'image/webp', quality: coverThumbnailQuality })
		const data = new Uint8Array(await transformed.response().arrayBuffer())
		if (!validCoverSize(data.byteLength) || !isWebpBytes(data)) return undefined
		return data
	} catch {
		return undefined
	}
}

interface CoverSource {
	key: string
	contentType: CoverImage['contentType']
	ext: CoverImage['ext']
	etag?: string
	validateWebp: boolean
}

const readValidThumbnail = async (
	bucket: R2BucketLike,
	key: string,
	sourceEtag: string,
) => {
	const object = await coverObject(bucket, key)
	if (!object) return undefined
	if (object.customMetadata?.[thumbnailSourceEtagMetadata] !== sourceEtag) {
		await object.body.cancel().catch(() => undefined)
		return undefined
	}
	const data = await readObjectData(object)
	return isWebpBytes(data) ? data : undefined
}

const serveResizedCover = async (
	env: LibraryEnv,
	thumbnailKey: string,
	cover: CoverImage,
	sourceEtag: string | undefined,
	width: number,
) => {
	if (!env.IMAGES || !sourceEtag) return serveCoverImage(cover)
	const thumbnail = await resizeCover(env.IMAGES, cover, width)
	if (!thumbnail) return serveCoverImage(cover)
	await env.BOOKS.put(thumbnailKey, thumbnail, {
		customMetadata: { [thumbnailSourceEtagMetadata]: sourceEtag },
	}).catch(() => undefined)
	return serveCoverImage({ data: thumbnail, contentType: 'image/webp' })
}

const serveCoverSource = async (
	env: LibraryEnv,
	thumbnailKey: string,
	source: CoverSource,
	width: number,
) => {
	if (source.etag) {
		const thumbnail = await readValidThumbnail(
			env.BOOKS,
			thumbnailKey,
			source.etag,
		)
		if (thumbnail)
			return serveCoverImage({ data: thumbnail, contentType: 'image/webp' })
	}
	const object = await coverObject(env.BOOKS, source.key)
	if (!object) return undefined
	const data = await readObjectData(object)
	if (source.validateWebp && !isWebpBytes(data)) return undefined
	return serveResizedCover(
		env,
		thumbnailKey,
		{ data, contentType: source.contentType, ext: source.ext },
		source.etag,
		width,
	)
}

const coverWidth = (request: Request) => {
	const value = Number(new URL(request.url).searchParams.get('width'))
	return coverThumbnailWidths.some((width) => width === value)
		? value
		: defaultCoverThumbnailWidth
}

const serveCover = async (env: LibraryEnv, book: CloudBook, width: number) => {
	if (!env.IMAGES) {
		if (book.hasCover === true) return serveMarkedCover(env.BOOKS, book)
		const cover =
			(await storedCover(env.BOOKS, book.id)) ??
			(await generateCover(env.BOOKS, book))
		return cover ? serveCoverImage(cover) : response('Not found', 404)
	}

	const thumbnailKey = coverThumbnailKey(book.id, width)
	if (book.hasCover === true) {
		const key = `covers/${book.id}.webp`
		const metadata = await env.BOOKS.head(key)
		if (!metadata || !validCoverSize(metadata.size))
			return response('Not found', 404)
		const result = await serveCoverSource(
			env,
			thumbnailKey,
			{
				key,
				contentType: 'image/webp',
				ext: 'webp',
				etag: metadata.etag,
				validateWebp: false,
			},
			width,
		)
		return result ?? response('Not found', 404)
	}

	for (const kind of storedCoverKinds) {
		const key = `covers/${book.id}.${kind.ext}`
		const metadata = await env.BOOKS.head(key)
		if (!metadata || !validCoverSize(metadata.size)) continue
		const result = await serveCoverSource(
			env,
			thumbnailKey,
			{
				key,
				contentType: kind.contentType,
				ext: kind.ext,
				etag: metadata.etag,
				validateWebp: kind.ext === 'webp',
			},
			width,
		)
		if (result) return result
	}

	const cover = await generateCover(env.BOOKS, book)
	if (!cover) return response('Not found', 404)
	return serveResizedCover(env, thumbnailKey, cover, cover.sourceEtag, width)
}

type ListedLibrary = {
	key: string | undefined
	manifest: LibraryResponse
}

// The R2 manifest with any D1 edits overlaid; without D1 it is the stored manifest.
// The key pairs the R2 object validator with the D1 edit revision.
const readListedLibraryDetails = async (
	env: LibraryEnv,
): Promise<ListedLibrary | null> => {
	const stored = await readManifestDetails(env.BOOKS)
	if (!stored.manifest) return null
	if (!env.DB) return { key: stored.key, manifest: stored.manifest }
	const snapshot = await readEditSnapshot(env.DB)
	return {
		key:
			stored.key === undefined
				? undefined
				: `${stored.key}:${snapshot.revision}`,
		manifest: overlayEdits(stored.manifest, snapshot.edits),
	}
}

const readListedLibrary = async (env: LibraryEnv) =>
	(await readListedLibraryDetails(env))?.manifest ?? null

// A D1 outage must not block a download: the stored name is used instead.
const readDownloadLibrary = (env: LibraryEnv) =>
	readListedLibrary(env).catch(() => readManifest(env.BOOKS))

// Downloads use the edited file name; the R2 object key stays the stored id and format.
// Covers skip the D1 read because many load at once and never use the name.
const serveBookAsset = async (env: LibraryEnv, request: Request) => {
	const { pathname } = new URL(request.url)
	const match = bookAssetPattern.exec(pathname)
	if (!match) return response('Not found', 404)
	const manifest = match[2]
		? await readManifest(env.BOOKS)
		: await readDownloadLibrary(env)
	if (!manifest) return response('Service unavailable', 503)
	const book = manifest.books.find((entry) => entry.id === match[1])
	if (!book) return response('Not found', 404)
	return match[2]
		? serveCover(env, book, coverWidth(request))
		: downloadBook(env.BOOKS, book)
}

// The list is the R2 manifest with any D1 edits overlaid; without D1 it is served as stored.
const serveBookList = async (request: Request, env: LibraryEnv) => {
	const listed = await readListedLibraryDetails(env)
	if (!listed) return response('Invalid library manifest', 503)
	const etag = listed.key === undefined ? undefined : JSON.stringify(listed.key)
	const headers: Record<string, string> = {}
	if (etag) headers.ETag = etag
	if (etag && request.headers.get('If-None-Match') === etag)
		return response(null, 304, headers)
	return response(JSON.stringify(listed.manifest), 200, {
		...headers,
		'Content-Type': 'application/json; charset=utf-8',
	})
}

// Book edits are D1-only writes; they live in their own module.
const serveEdit = (request: Request, env: LibraryEnv) =>
	handleBookEdit(request, env.DB, () => readManifest(env.BOOKS))

const withSession = (result: Response, stamp: string) => {
	if (result.ok) result.headers.set(sessionHeader, stamp)
	return result
}

// Only catalog operations need a stamp; cover and book downloads skip the digest.
const serveListRoute = async (request: Request, env: LibraryEnv) => {
	const stamp = await sessionStamp(
		request.headers.get('Cf-Access-Jwt-Assertion')!,
	)
	if (request.method === 'HEAD') return withSession(response(null, 200), stamp)
	if (request.method === 'PATCH')
		return withSession(await serveEdit(request, env), stamp)
	return withSession(await serveBookList(request, env), stamp)
}

const serveLibrary = async (
	request: Request,
	env: LibraryEnv,
	pathname: string,
) => {
	try {
		if (pathname === '/api/books') {
			if (
				request.method === 'GET' ||
				request.method === 'HEAD' ||
				request.method === 'PATCH'
			)
				return await serveListRoute(request, env)
			return response('Method not allowed', 405, { Allow: 'GET, HEAD, PATCH' })
		}
		if (request.method !== 'GET')
			return response('Method not allowed', 405, { Allow: 'GET' })
		return await serveBookAsset(env, request)
	} catch {
		return response('Service unavailable', 503)
	}
}

export const handleLibrary = async (request: Request, env: LibraryEnv) => {
	const { pathname } = new URL(request.url)
	if (pathname !== '/api/books' && !pathname.startsWith('/api/books/'))
		return response('Not found', 404)
	const auth = await verifiedSubject(request, env)
	if (auth.status !== 200)
		return response(
			auth.status === 503 ? 'Service unavailable' : 'Unauthorized',
			auth.status,
		)
	const result = await serveLibrary(request, env, pathname)
	if (result.status === 200 && bookAssetPattern.exec(pathname)?.[2])
		result.headers.set(sessionExpiresHeader, String(auth.expiresAt))
	return result
}
