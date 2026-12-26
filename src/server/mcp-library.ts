import type { BookStatus } from '#lib/library/reading-status.ts'
import { parseStatuses } from '#lib/library/reading-status.ts'
import type { LibraryResponse } from '#lib/library/types.ts'
import { handleLibrary, type LibraryEnv } from '#server/library.ts'
import type { PositionRow } from '#server/mcp-books.ts'
import {
	handleReadLater,
	handleReadLaterItem,
	handleReadLaterSeriesItem,
} from '#server/read-later.ts'
import { handleReadingPositions } from '#server/reading-positions.ts'
import {
	handleReadingStatus,
	handleReadingStatuses,
} from '#server/reading-status.ts'

export interface McpContext {
	env: LibraryEnv
	assertion: string
	origin: string
}

export interface SaveRow {
	bookId: string
	savedAt: number
}

export interface SeriesSaveRow {
	series: string
	savedAt: number
}

const requestFor = (
	context: McpContext,
	path: string,
	init: RequestInit = {},
) => {
	const headers = new Headers({
		'Cf-Access-Jwt-Assertion': context.assertion,
		Origin: context.origin,
	})
	if (init.body !== undefined) headers.set('Content-Type', 'application/json')
	return new Request(new URL(path, context.origin), { ...init, headers })
}

// Throws on a non-OK response; the caller never sees the response body.
const readJson = async <Data>(pending: Promise<Response>) => {
	const response = await pending
	if (!response.ok) {
		await response.body?.cancel()
		throw new Error(`library request failed: ${response.status}`)
	}
	return (await response.json()) as Data
}

export const loadBooks = (context: McpContext) =>
	readJson<LibraryResponse>(
		handleLibrary(requestFor(context, '/api/books'), context.env),
	)

export const loadStatuses = async (context: McpContext) => {
	const statuses = parseStatuses(
		await readJson<unknown>(
			handleReadingStatuses(
				requestFor(context, '/api/reading-status'),
				context.env,
			),
		),
	)
	if (statuses === undefined) throw new Error('invalid reading statuses')
	return statuses
}

export const loadPositions = async (context: McpContext) => {
	const data = await readJson<{ positions: PositionRow[] }>(
		handleReadingPositions(
			requestFor(context, '/api/reading-positions'),
			context.env,
		),
	)
	return data.positions
}

export const loadSaves = async (context: McpContext) => {
	const data = await readJson<{
		saves: SaveRow[]
		seriesSaves: SeriesSaveRow[]
	}>(handleReadLater(requestFor(context, '/api/read-later'), context.env))
	return { books: data.saves, series: data.seriesSaves }
}

export const writeStatus = (
	context: McpContext,
	bookId: string,
	status: BookStatus,
) => {
	const init =
		status === 'unread'
			? { method: 'DELETE' }
			: { method: 'PUT', body: JSON.stringify({ status }) }
	const request = requestFor(context, `/api/reading-status/${bookId}`, init)
	return readJson<unknown>(handleReadingStatus(request, context.env, bookId))
}

export const writeBookSave = (
	context: McpContext,
	bookId: string,
	saved: boolean,
) => {
	const request = requestFor(context, `/api/read-later/${bookId}`, {
		method: saved ? 'PUT' : 'DELETE',
	})
	return readJson<unknown>(handleReadLaterItem(request, context.env, bookId))
}

export const writeSeriesSave = (
	context: McpContext,
	series: string,
	saved: boolean,
) => {
	const path = `/api/read-later-series/${encodeURIComponent(series)}`
	const request = requestFor(context, path, {
		method: saved ? 'PUT' : 'DELETE',
	})
	return readJson<unknown>(
		handleReadLaterSeriesItem(request, context.env, series),
	)
}
