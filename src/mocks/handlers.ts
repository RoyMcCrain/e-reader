import { http, HttpResponse } from 'msw'

import { parseReadLaterSeriesName } from '#lib/library/metadata.ts'
import { loadMockLibrary } from '#mocks/data.ts'

interface StoredPosition {
	cfi: string
	revision: number
	mutationId: string
	updatedAt: number
}

interface StoredReadingStatus {
	status: 'unread' | 'reading' | 'finished'
	updatedAt: number
}

interface Mutation {
	cfi: string
	baseRevision: number
	mutationId: string
}

const seedAgo = [
	[1, 2 * 60 * 60 * 1000],
	[4, 26 * 60 * 60 * 1000],
	[6, 3 * 24 * 60 * 60 * 1000],
	[2, 5 * 24 * 60 * 60 * 1000],
	[9, 9 * 24 * 60 * 60 * 1000],
	[7, 20 * 24 * 60 * 60 * 1000],
	[3, 40 * 24 * 60 * 60 * 1000],
] as const

const seedCfi = 'epubcfi(/6/2!/4/2/1:0)'
const seedMutationId = '00000000-0000-4000-8000-000000000001'

const positions = new Map<string, StoredPosition>()
const readingStatuses = new Map<string, StoredReadingStatus>()
const readLater = new Map<string, number>()
const readLaterSeries = new Map<string, number>()

// Resolves once the seeded positions exist; handlers await it so a request
// arriving during the async seed never sees an empty or half-built store.
let seeded: Promise<void> = Promise.resolve()

const seed = async () => {
	const { books } = await loadMockLibrary()
	const now = Date.now()
	const entries = seedAgo.map(
		([index, ago]) =>
			[
				books[index - 1]!.id,
				{
					cfi: seedCfi,
					revision: 1,
					mutationId: seedMutationId,
					updatedAt: Math.floor((now - ago) / 1000),
				},
			] as const,
	)
	positions.clear()
	for (const [bookId, position] of entries) positions.set(bookId, position)
	readingStatuses.clear()
	readingStatuses.set(books[0]!.id, {
		status: 'finished',
		updatedAt: Math.floor(now / 1000) - 2 * 24 * 60 * 60,
	})
	readingStatuses.set(books[1]!.id, {
		status: 'reading',
		updatedAt: Math.floor(now / 1000) - 24 * 60 * 60,
	})
}

export const resetMockPositions = () => {
	seeded = seed()
	return seeded
}

let readLaterNow = 1_700_000_000

export const resetMockReadLater = () => {
	readLater.clear()
	readLaterSeries.clear()
	readLaterNow = 1_700_000_000
}

seeded = seed()

const isMutation = (value: unknown): value is Mutation => {
	if (typeof value !== 'object' || value === null) return false
	const { cfi, baseRevision, mutationId } = value as Record<string, unknown>
	return (
		typeof cfi === 'string' &&
		typeof mutationId === 'string' &&
		typeof baseRevision === 'number' &&
		Number.isSafeInteger(baseRevision) &&
		baseRevision >= 0
	)
}

const readMutation = async (request: Request) => {
	const body: unknown = await request.json().catch(() => undefined)
	return isMutation(body) ? body : undefined
}

const idOf = (params: Record<string, string | readonly string[] | undefined>) =>
	String(params.id)

// MSW decodes path params before handlers run.
const seriesOf = (
	params: Record<string, string | readonly string[] | undefined>,
) => parseReadLaterSeriesName(String(params.name))

const listPositions = async () => {
	await seeded
	const items = [...positions.entries()]
		.map(([bookId, position]) => ({ bookId, updatedAt: position.updatedAt }))
		.sort(
			(left, right) =>
				right.updatedAt - left.updatedAt ||
				left.bookId.localeCompare(right.bookId),
		)
	return HttpResponse.json({ positions: items })
}

const getPosition = async (bookId: string) => {
	await seeded
	return HttpResponse.json({ position: positions.get(bookId) ?? null })
}

// Mirrors the server replay: the same mutation id answers from the stored row.
const replayOrConflict = (stored: StoredPosition, mutation: Mutation) =>
	stored.cfi === mutation.cfi
		? HttpResponse.json({ position: stored })
		: HttpResponse.json({ position: stored }, { status: 409 })

const putPosition = async (bookId: string, request: Request) => {
	await seeded
	const mutation = await readMutation(request)
	if (!mutation)
		return HttpResponse.json({ error: 'invalid payload' }, { status: 400 })
	const stored = positions.get(bookId)
	if (stored?.mutationId === mutation.mutationId)
		return replayOrConflict(stored, mutation)
	// A missing position counts as revision 0.
	const revision = stored?.revision ?? 0
	if (revision !== mutation.baseRevision)
		return HttpResponse.json({ position: stored ?? null }, { status: 409 })
	const position = {
		cfi: mutation.cfi,
		revision: revision + 1,
		mutationId: mutation.mutationId,
		updatedAt: Math.floor(Date.now() / 1000),
	}
	positions.set(bookId, position)
	return HttpResponse.json({ position })
}

const bookFile = async (id: string) => {
	const { files } = await loadMockLibrary()
	return files.get(id)
}

const newestFirst =
	<T extends { savedAt: number }>(key: (item: T) => string) =>
	(left: T, right: T) =>
		right.savedAt - left.savedAt || key(left).localeCompare(key(right))

const listReadLater = () =>
	HttpResponse.json({
		saves: [...readLater.entries()]
			.map(([bookId, savedAt]) => ({ bookId, savedAt }))
			.sort(newestFirst((save) => save.bookId)),
		seriesSaves: [...readLaterSeries.entries()]
			.map(([series, savedAt]) => ({ series, savedAt }))
			.sort(newestFirst((save) => save.series)),
	})

// Monotonic counter instead of wall time so listing order stays deterministic.
const nextReadLaterSavedAt = () => {
	readLaterNow += 1
	return readLaterNow
}

const putReadLater = (bookId: string) => {
	const savedAt = nextReadLaterSavedAt()
	readLater.set(bookId, savedAt)
	return HttpResponse.json({ saved: { bookId, savedAt } })
}

const putReadLaterSeries = (name: string | undefined) => {
	if (name === undefined)
		return HttpResponse.json({ error: 'invalid series name' }, { status: 400 })
	const savedAt = nextReadLaterSavedAt()
	readLaterSeries.set(name, savedAt)
	return HttpResponse.json({ saved: { series: name, savedAt } })
}

const readingStatusJson = (bookId: string) =>
	HttpResponse.json({
		status: readingStatuses.has(bookId)
			? { bookId, ...readingStatuses.get(bookId)! }
			: null,
	})

const listReadingStatuses = async () => {
	await seeded
	return HttpResponse.json({
		statuses: [...readingStatuses.entries()]
			.filter(([, stored]) => stored.status !== 'unread')
			.map(([bookId, stored]) => ({ bookId, status: stored.status })),
	})
}

const validReportedAt = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const postReadingStatus = async (bookId: string, request: Request) => {
	await seeded
	const body: unknown = await request.json().catch(() => undefined)
	if (typeof body !== 'object' || body === null)
		return HttpResponse.json({ error: 'invalid payload' }, { status: 400 })
	const { reportedAt } = body as Record<string, unknown>
	if (!validReportedAt(reportedAt))
		return HttpResponse.json({ error: 'invalid payload' }, { status: 400 })
	const stored = readingStatuses.get(bookId)
	if (!stored || (stored.status === 'unread' && stored.updatedAt < reportedAt))
		readingStatuses.set(bookId, { status: 'reading', updatedAt: reportedAt })
	return readingStatusJson(bookId)
}

const validReadingStatus = (value: unknown): value is 'reading' | 'finished' =>
	value === 'reading' || value === 'finished'

const parsePutReadingStatus = (body: unknown) => {
	if (typeof body !== 'object' || body === null) return undefined
	const { status, reportedAt } = body as Record<string, unknown>
	if (!validReadingStatus(status)) return undefined
	if (reportedAt !== undefined && !validReportedAt(reportedAt)) return undefined
	return { status, reportedAt }
}

const putReadingStatus = async (bookId: string, request: Request) => {
	await seeded
	const body: unknown = await request.json().catch(() => undefined)
	const write = parsePutReadingStatus(body)
	if (!write)
		return HttpResponse.json({ error: 'invalid payload' }, { status: 400 })
	const stored = readingStatuses.get(bookId)
	if (
		write.reportedAt === undefined ||
		!stored ||
		stored.updatedAt < write.reportedAt ||
		(stored.updatedAt === write.reportedAt && stored.status !== 'unread')
	)
		readingStatuses.set(bookId, {
			status: write.status,
			updatedAt: write.reportedAt ?? Math.floor(Date.now() / 1000),
		})
	return readingStatusJson(bookId)
}

const deleteReadingStatus = async (bookId: string) => {
	await seeded
	readingStatuses.set(bookId, {
		status: 'unread',
		updatedAt: Math.floor(Date.now() / 1000),
	})
	return HttpResponse.json({ deleted: true })
}

const catalogHeaders = {
	'X-Library-Session': 'mock-session',
	'Cache-Control': 'private, no-store',
}
const catalogValidator = '"mock-catalog-v1"'
const catalogListHeaders = { ...catalogHeaders, ETag: catalogValidator }

export const handlers = [
	http.head(
		'*/api/books',
		() => new HttpResponse(null, { headers: catalogHeaders }),
	),
	http.get('*/api/books', async ({ request }) => {
		if (request.headers.get('If-None-Match') === catalogValidator)
			return new HttpResponse(null, {
				status: 304,
				headers: catalogListHeaders,
			})
		return HttpResponse.json(
			{ books: (await loadMockLibrary()).books },
			{ headers: catalogListHeaders },
		)
	}),
	http.get('*/api/books/:id/cover', () =>
		HttpResponse.text('Not found', { status: 404 }),
	),
	http.get('*/api/books/:id', async ({ params }) => {
		const file = await bookFile(idOf(params))
		if (!file) return HttpResponse.text('Not found', { status: 404 })
		return new HttpResponse(file.body, {
			headers: { 'Content-Type': file.contentType },
		})
	}),
	http.get('*/api/reading-positions', listPositions),
	http.get('*/api/reading-positions/:id', ({ params }) =>
		getPosition(idOf(params)),
	),
	http.put('*/api/reading-positions/:id', ({ params, request }) =>
		putPosition(idOf(params), request),
	),
	http.get('*/api/reading-status', listReadingStatuses),
	http.post('*/api/reading-status/:id', ({ params, request }) =>
		postReadingStatus(idOf(params), request),
	),
	http.put('*/api/reading-status/:id', ({ params, request }) =>
		putReadingStatus(idOf(params), request),
	),
	http.delete('*/api/reading-status/:id', ({ params }) =>
		deleteReadingStatus(idOf(params)),
	),
	http.get('*/api/read-later', listReadLater),
	http.put('*/api/read-later/:id', ({ params }) => putReadLater(idOf(params))),
	http.delete('*/api/read-later/:id', ({ params }) => {
		readLater.delete(idOf(params))
		return HttpResponse.json({ deleted: true })
	}),
	http.put('*/api/read-later-series/:name', ({ params }) =>
		putReadLaterSeries(seriesOf(params)),
	),
	http.delete('*/api/read-later-series/:name', ({ params }) => {
		const series = seriesOf(params)
		if (series === undefined)
			return HttpResponse.json(
				{ error: 'invalid series name' },
				{ status: 400 },
			)
		readLaterSeries.delete(series)
		return HttpResponse.json({ deleted: true })
	}),
]
