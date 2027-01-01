import { validBookId } from '#lib/book-id.ts'
import { readLocalJson, writeLocalJson } from '#lib/local-json.ts'

const MAX_BOOKS = 200

export const readLocalBookRecords = <T>(
	storageKey: string,
	validRecord: (value: unknown) => value is T,
): Record<string, T> => {
	const parsed = readLocalJson(storageKey) ?? {}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
	return Object.fromEntries(
		Object.entries(parsed).filter(
			([key, value]) => validBookId(key) && validRecord(value),
		),
	)
}

// Oldest first; ties keep insertion order, so the book just written survives.
export const writeLocalBookRecords = <T extends { updatedAt: number }>(
	storageKey: string,
	records: Record<string, T>,
) => {
	const entries = Object.entries(records).sort(
		([, left], [, right]) => left.updatedAt - right.updatedAt,
	)
	writeLocalJson(storageKey, Object.fromEntries(entries.slice(-MAX_BOOKS)))
}
