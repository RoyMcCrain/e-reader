import { validBookId } from '#lib/book-id.ts'
import { validNonNegativeInteger } from '#lib/integer.ts'
import { validBookFormat } from '#lib/library/book-format'
import { readLocalJson, writeLocalJson } from '#lib/local-json.ts'

export interface LastSession {
	bookId: string
	name: string
	format: 'epub' | 'zip'
	updatedAt: number
	progress?: number
}

export const LAST_SESSION_KEY = 'shiori.reader.last-session.v1'

const validName = (value: unknown): value is string =>
	typeof value === 'string' && value.length >= 1 && value.length <= 255
const toProgress = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value)
		? Math.min(100, Math.max(0, Math.round(value)))
		: undefined

const normalize = (value: unknown): LastSession | undefined => {
	if (!value || typeof value !== 'object') return undefined
	const row = value as Record<string, unknown>
	if (
		!validBookId(row.bookId) ||
		!validName(row.name) ||
		!validBookFormat(row.format) ||
		!validNonNegativeInteger(row.updatedAt)
	)
		return undefined
	return {
		bookId: row.bookId,
		name: row.name,
		format: row.format,
		updatedAt: row.updatedAt,
		progress: toProgress(row.progress),
	}
}

export const readLastSession = (): LastSession | undefined =>
	normalize(readLocalJson(LAST_SESSION_KEY))

export const writeLastSession = (value: {
	bookId: string
	name: string
	format: LastSession['format']
	atEnd?: boolean
	progress?: number
}): void => {
	if (!validBookId(value.bookId) || !validName(value.name)) return
	if (!validBookFormat(value.format)) return
	if (value.atEnd) {
		clearLastSession()
		return
	}
	writeLocalJson(LAST_SESSION_KEY, {
		bookId: value.bookId,
		name: value.name,
		format: value.format,
		updatedAt: Date.now(),
		progress: toProgress(value.progress),
	})
}

export const clearLastSession = (): void => {
	try {
		globalThis.localStorage?.removeItem(LAST_SESSION_KEY)
	} catch {
		// Storage can be disabled; nothing to clear.
	}
}
