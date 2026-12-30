import * as v from 'valibot'

import { bookIdPattern } from '#lib/book-id.ts'

import { fileBaseName, filenamePattern } from './file-name.ts'
import { parseBookGenre } from './genres.ts'
import type { BookGenre } from './genres.ts'
import { parseAuthorName, parseReadLaterSeriesName } from './metadata.ts'

export const maxBookEditIds = 1000
export const maxAuthorsPerBook = 20

export interface BookChanges {
	name?: string
	authors?: string[]
	genre?: BookGenre | ''
	series?: string
}

export type BookEditRequest =
	| { kind: 'books'; ids: string[]; changes: BookChanges }
	| { kind: 'rename-series'; from: string; to: string }

// Single-line values reuse the metadata rules; the trim happens only after the check passes.
const singleLineName = v.pipe(
	v.string(),
	v.check(
		(value) => parseAuthorName(value) !== undefined,
		'1行の名前を入力してください。',
	),
	v.transform((value) => value.trim()),
)

// Series names also refuse the dot segments, because the name is a URL path segment.
const seriesName = v.pipe(
	v.string(),
	v.check(
		(value) => parseReadLaterSeriesName(value) !== undefined,
		'シリーズ名を入力してください。',
	),
	v.transform((value) => value.trim()),
)

// The full file name is checked here; the route adds the extension rule for the book format.
const fileName = v.pipe(
	v.string(),
	v.regex(filenamePattern),
	v.transform((value) => value.trim()),
	v.check(
		(value) => fileBaseName(value) !== '',
		'ファイル名を入力してください。',
	),
)

const bookId = v.pipe(v.string(), v.regex(bookIdPattern))

const bookIds = v.pipe(
	v.array(bookId),
	v.minLength(1),
	v.maxLength(maxBookEditIds),
	v.check(
		(ids) => new Set(ids).size === ids.length,
		'同じ本を重複して指定できません。',
	),
)

// Duplicates are removed after every name is valid, keeping the first-seen order.
const authorNames = v.pipe(
	v.array(singleLineName),
	v.maxLength(maxAuthorsPerBook),
	v.transform((names) => [...new Set(names)]),
)

// Empty strings are explicit clears; other values must pass the normal shelf rules.
const bookChanges = v.pipe(
	v.strictObject({
		name: v.exactOptional(fileName),
		authors: v.exactOptional(authorNames),
		genre: v.exactOptional(
			v.union([
				v.literal(''),
				v.custom<BookGenre>((value) => parseBookGenre(value) !== undefined),
			]),
		),
		series: v.exactOptional(v.union([v.literal(''), seriesName])),
	}),
	v.check(
		(changes) => Object.keys(changes).length > 0,
		'変更内容を指定してください。',
	),
)

const booksRequest = v.pipe(
	v.strictObject({
		kind: v.literal('books'),
		ids: bookIds,
		changes: bookChanges,
	}),
	v.check(
		(request) => request.changes.name === undefined || request.ids.length === 1,
		'ファイル名は1冊のみ変更できます。',
	),
)

const seriesRenameRequest = v.pipe(
	v.strictObject({
		kind: v.literal('rename-series'),
		from: seriesName,
		to: seriesName,
	}),
	v.check(
		(request) => request.from !== request.to,
		'新しいシリーズ名を入力してください。',
	),
)

const bookEditRequest = v.union([booksRequest, seriesRenameRequest])

// Accepts only the documented shapes; every unexpected field rejects the whole request.
export const parseBookEditRequest = (
	value: unknown,
): BookEditRequest | undefined => {
	const result = v.safeParse(bookEditRequest, value)
	return result.success ? result.output : undefined
}

// The rename dialog gets its narrowed request from the same schema as the route.
export const parseSeriesRenameRequest = (from: string, to: string) => {
	const request = parseBookEditRequest({ kind: 'rename-series', from, to })
	return request?.kind === 'rename-series' ? request : undefined
}
