import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import { toStandardJsonSchema } from '@valibot/to-json-schema'
import * as v from 'valibot'

import { filterBooks, sortBooks } from '#lib/library/bookshelf.ts'
import { genreFilterOptions } from '#lib/library/genres.ts'
import {
	statusFilterOptions,
	type BookStatus,
} from '#lib/library/reading-status.ts'
import type { CloudBook } from '#lib/library/types.ts'
import { bookView, isoTime, resolveBookRows } from '#server/mcp-books.ts'
import {
	loadBooks,
	loadPositions,
	loadSaves,
	loadStatuses,
	writeBookSave,
	writeSeriesSave,
	writeStatus,
	type McpContext,
} from '#server/mcp-library.ts'

type ToolResult = CallToolResult

const toolResult = (value: Record<string, unknown>) => ({
	content: [{ type: 'text' as const, text: JSON.stringify(value) }],
	structuredContent: value,
})

const toolError = (message: string) => ({
	...toolResult({ error: message }),
	isError: true as const,
})

// Failures from the library layer carry no detail, so only a generic message leaves the server.
const guard =
	<Input>(run: (input: Input) => Promise<ToolResult>) =>
	async (input: Input) => {
		try {
			return await run(input)
		} catch {
			return toolError('書庫を処理できませんでした。')
		}
	}

const readOnly = { readOnlyHint: true, openWorldHint: false }
const writeOnly = {
	readOnlyHint: false,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
}

// No RegExp flags: they cannot be expressed in JSON Schema.
const bookIdInput = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))
const textInput = v.pipe(v.string(), v.minLength(1), v.maxLength(240))
const limitInput = v.optional(
	v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(50)),
)
const genreValues = genreFilterOptions.map((option) => option.value)
const statusFilterValues = statusFilterOptions.map((option) => option.value)
const bookStatusValues = [
	'unread',
	'reading',
	'finished',
] as const satisfies readonly BookStatus[]

const searchSchema = v.strictObject({
	query: v.optional(v.pipe(v.string(), v.maxLength(240))),
	genre: v.optional(v.picklist(genreValues)),
	status: v.optional(v.picklist(statusFilterValues)),
	series: v.optional(textInput),
	sort: v.optional(v.picklist(['series', 'newest', 'title'])),
	limit: limitInput,
	offset: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
})
const bookIdSchema = v.strictObject({ bookId: bookIdInput })
const recentSchema = v.strictObject({ limit: limitInput })
const statusSchema = v.strictObject({
	bookId: bookIdInput,
	status: v.picklist(bookStatusValues),
})
const bookSaveSchema = v.strictObject({
	bookId: bookIdInput,
	saved: v.boolean(),
})
const seriesSaveSchema = v.strictObject({
	series: textInput,
	saved: v.boolean(),
})

const newestFirst = <Row>(rows: Row[], time: (row: Row) => number) =>
	[...rows].sort((left, right) => time(right) - time(left))

const seriesExists = (books: CloudBook[], series: string) =>
	books.some((book) => book.series === series)

const search = async (
	context: McpContext,
	input: v.InferOutput<typeof searchSchema>,
) => {
	const data = await loadBooks(context)
	const statuses = await loadStatuses(context)
	const inSeries = data.books.filter(
		(book) => input.series === undefined || book.series === input.series,
	)
	const matched = filterBooks(inSeries, {
		query: input.query ?? '',
		format: 'all',
		genre: input.genre,
		status: input.status,
		statuses,
	})
	const sorted = sortBooks(matched, input.sort ?? 'series')
	const offset = input.offset ?? 0
	const limit = input.limit ?? 20
	return toolResult({
		total: sorted.length,
		books: sorted
			.slice(offset, offset + limit)
			.map((book) => bookView(book, statuses)),
	})
}

const getBook = async (
	context: McpContext,
	input: v.InferOutput<typeof bookIdSchema>,
) => {
	const data = await loadBooks(context)
	const book = data.books.find((item) => item.id === input.bookId)
	if (!book) return toolError('書籍が見つかりません。')
	const statuses = await loadStatuses(context)
	const saves = await loadSaves(context)
	const positions = await loadPositions(context)
	const position = positions.find((row) => row.bookId === input.bookId)
	return toolResult({
		...bookView(book, statuses),
		savedForLater: saves.books.some((save) => save.bookId === input.bookId),
		...(position === undefined
			? {}
			: { lastReadAt: isoTime(position.updatedAt) }),
	})
}

const listRecent = async (
	context: McpContext,
	input: v.InferOutput<typeof recentSchema>,
) => {
	const data = await loadBooks(context)
	const statuses = await loadStatuses(context)
	const positions = await loadPositions(context)
	const rows = newestFirst(
		resolveBookRows(data.books, positions),
		({ row }) => row.updatedAt,
	)
	return toolResult({
		books: rows.slice(0, input.limit ?? 10).map(({ book, row }) => ({
			...bookView(book, statuses),
			lastReadAt: isoTime(row.updatedAt),
		})),
	})
}

const listReadLater = async (context: McpContext) => {
	const data = await loadBooks(context)
	const statuses = await loadStatuses(context)
	const saves = await loadSaves(context)
	const books = newestFirst(
		resolveBookRows(data.books, saves.books),
		({ row }) => row.savedAt,
	)
	const series = newestFirst(
		saves.series.filter((save) => seriesExists(data.books, save.series)),
		(save) => save.savedAt,
	)
	return toolResult({
		books: books.map(({ book, row }) => ({
			...bookView(book, statuses),
			savedAt: isoTime(row.savedAt),
		})),
		series: series.map((save) => ({
			series: save.series,
			savedAt: isoTime(save.savedAt),
		})),
	})
}

const setStatus = async (
	context: McpContext,
	input: v.InferOutput<typeof statusSchema>,
) => {
	const data = await loadBooks(context)
	if (!data.books.some((book) => book.id === input.bookId))
		return toolError('書籍が見つかりません。')
	await writeStatus(context, input.bookId, input.status)
	return toolResult({ bookId: input.bookId, status: input.status })
}

// Removing a save is always allowed, so a stale save can be cleared.
const setBookSave = async (
	context: McpContext,
	input: v.InferOutput<typeof bookSaveSchema>,
) => {
	if (input.saved) {
		const data = await loadBooks(context)
		if (!data.books.some((book) => book.id === input.bookId))
			return toolError('書籍が見つかりません。')
	}
	await writeBookSave(context, input.bookId, input.saved)
	return toolResult({ bookId: input.bookId, saved: input.saved })
}

const setSeriesSave = async (
	context: McpContext,
	input: v.InferOutput<typeof seriesSaveSchema>,
) => {
	if (input.saved) {
		const data = await loadBooks(context)
		if (!seriesExists(data.books, input.series))
			return toolError('シリーズが見つかりません。')
	}
	await writeSeriesSave(context, input.series, input.saved)
	return toolResult({ series: input.series, saved: input.saved })
}

export const registerReaderTools = (server: McpServer, context: McpContext) => {
	server.registerTool(
		'search_books',
		{
			description:
				'書庫の書籍を検索します。条件で絞り込み、並べ替えと件数指定ができます。',
			inputSchema: toStandardJsonSchema(searchSchema),
			annotations: readOnly,
		},
		guard((input: v.InferOutput<typeof searchSchema>) =>
			search(context, input),
		),
	)
	server.registerTool(
		'get_book',
		{
			description:
				'書籍の書誌、読書状態、あとで読む、最後に読んだ日時を取得します。',
			inputSchema: toStandardJsonSchema(bookIdSchema),
			annotations: readOnly,
		},
		guard((input: v.InferOutput<typeof bookIdSchema>) =>
			getBook(context, input),
		),
	)
	server.registerTool(
		'list_recent_books',
		{
			description: '最後に読んだ書籍を新しい順に取得します。',
			inputSchema: toStandardJsonSchema(recentSchema),
			annotations: readOnly,
		},
		guard((input: v.InferOutput<typeof recentSchema>) =>
			listRecent(context, input),
		),
	)
	server.registerTool(
		'list_read_later',
		{
			description: 'あとで読む書籍とシリーズを、保存した新しい順に取得します。',
			inputSchema: toStandardJsonSchema(v.strictObject({})),
			annotations: readOnly,
		},
		guard(() => listReadLater(context)),
	)
	server.registerTool(
		'set_reading_status',
		{
			description: '書籍の読書状態を未読、途中、完了のいずれかに設定します。',
			inputSchema: toStandardJsonSchema(statusSchema),
			annotations: writeOnly,
		},
		guard((input: v.InferOutput<typeof statusSchema>) =>
			setStatus(context, input),
		),
	)
	server.registerTool(
		'set_book_read_later',
		{
			description: '書籍をあとで読む一覧に追加または削除します。',
			inputSchema: toStandardJsonSchema(bookSaveSchema),
			annotations: writeOnly,
		},
		guard((input: v.InferOutput<typeof bookSaveSchema>) =>
			setBookSave(context, input),
		),
	)
	server.registerTool(
		'set_series_read_later',
		{
			description: 'シリーズをあとで読む一覧に追加または削除します。',
			inputSchema: toStandardJsonSchema(seriesSaveSchema),
			annotations: writeOnly,
		},
		guard((input: v.InferOutput<typeof seriesSaveSchema>) =>
			setSeriesSave(context, input),
		),
	)
}
