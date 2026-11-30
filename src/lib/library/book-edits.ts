import { parseBookGenre } from './genres.ts'
import type { BookGenre } from './genres.ts'
import { parseAuthorName, parseReadLaterSeriesName } from './metadata.ts'

export const maxBookEditIds = 1000
export const maxAuthorsPerBook = 20

export interface BookChanges {
	title?: string
	authors?: string[]
	genre?: BookGenre | ''
	series?: string
}

export type BookEditRequest =
	| { kind: 'books'; ids: string[]; changes: BookChanges }
	| { kind: 'rename-series'; from: string; to: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const bookIdPattern = /^[a-f0-9]{64}$/u

const parseIds = (value: unknown) => {
	if (!Array.isArray(value) || value.length === 0) return undefined
	if (value.length > maxBookEditIds) return undefined
	if (!value.every((id) => typeof id === 'string' && bookIdPattern.test(id)))
		return undefined
	return new Set(value).size === value.length ? (value as string[]) : undefined
}

// Empty strings are explicit clears; other values must pass the normal shelf rules.
const parseGenre = (value: unknown) => {
	if (value === '') return ''
	return parseBookGenre(value)
}

const parseSeries = (value: unknown) => {
	if (value === '') return ''
	return parseReadLaterSeriesName(value)
}

const parseAuthors = (value: unknown) => {
	if (!Array.isArray(value) || value.length > maxAuthorsPerBook)
		return undefined
	if (value.length === 0) return []
	const names = value.map(parseAuthorName)
	if (names.some((name) => name === undefined)) return undefined
	return [...new Set(names as string[])]
}

// Titles and authors share the single-line rule; the name is the display label.
const parseTitle = (value: unknown) => {
	if (value === '') return ''
	return parseAuthorName(value)
}

// Each field's parser returns undefined when the value is invalid.
const fieldParsers = {
	title: (ids: string[], value: unknown) =>
		ids.length === 1 ? parseTitle(value) : undefined,
	authors: (_ids: string[], value: unknown) => parseAuthors(value),
	genre: (_ids: string[], value: unknown) => parseGenre(value),
	series: (_ids: string[], value: unknown) => parseSeries(value),
} as const

// Each key is parsed by its own rule; any unknown or invalid field rejects the whole change set.
const parseChanges = (
	ids: string[],
	value: unknown,
): BookChanges | undefined => {
	if (!isRecord(value)) return undefined
	const keys = Object.keys(value)
	if (keys.length === 0) return undefined
	const changes: Record<string, unknown> = {}
	for (const key of keys) {
		if (!Object.hasOwn(fieldParsers, key)) return undefined
		const parser = fieldParsers[key as keyof typeof fieldParsers]
		const parsed = parser(ids, value[key])
		if (parsed === undefined) return undefined
		changes[key] = parsed
	}
	return changes as BookChanges
}

const parseBooksRequest = (value: Record<string, unknown>) => {
	const ids = parseIds(value.ids)
	if (!ids) return undefined
	const changes = parseChanges(ids, value.changes)
	return changes ? { kind: 'books' as const, ids, changes } : undefined
}

const parseRenameRequest = (value: Record<string, unknown>) => {
	const from = parseReadLaterSeriesName(value.from)
	const to = parseReadLaterSeriesName(value.to)
	if (from === undefined || to === undefined || from === to) return undefined
	return { kind: 'rename-series' as const, from, to }
}

const allowedKeys = {
	books: ['kind', 'ids', 'changes'],
	'rename-series': ['kind', 'from', 'to'],
} as const

// Accepts only the documented shapes; every unexpected field rejects the whole request.
export const parseBookEditRequest = (
	value: unknown,
): BookEditRequest | undefined => {
	if (!isRecord(value)) return undefined
	if (value.kind === 'books') {
		if (
			!Object.keys(value).every((key) =>
				allowedKeys.books.includes(key as never),
			)
		)
			return undefined
		return parseBooksRequest(value)
	}
	if (value.kind === 'rename-series') {
		if (
			!Object.keys(value).every((key) =>
				allowedKeys['rename-series'].includes(key as never),
			)
		)
			return undefined
		return parseRenameRequest(value)
	}
	return undefined
}
