import { parseCachedReadLaterState } from '#lib/library/read-later'
import type { ReadLaterState } from '#lib/library/read-later'
import { parseCachedRecency } from '#lib/library/recency'
import { readLocalJson, writeLocalJson } from '#lib/local-json.ts'

export const READ_LATER_CACHE_KEY = 'shiori.library.read-later.v1'
export const RECENCY_CACHE_KEY = 'shiori.library.recency.v1'

export const readCachedReadLater = (): ReadLaterState | undefined =>
	parseCachedReadLaterState(readLocalJson(READ_LATER_CACHE_KEY))

export const writeCachedReadLater = (state: ReadLaterState): void => {
	writeLocalJson(READ_LATER_CACHE_KEY, state)
}

export const readCachedRecency = (): Record<string, number> | undefined =>
	parseCachedRecency(readLocalJson(RECENCY_CACHE_KEY))

export const writeCachedRecency = (values: Record<string, number>): void => {
	writeLocalJson(RECENCY_CACHE_KEY, values)
}
