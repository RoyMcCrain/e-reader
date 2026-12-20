import { parseCachedReadLaterState } from '#lib/library/read-later'
import type { ReadLaterState } from '#lib/library/read-later'
import { parseCachedRecency } from '#lib/library/recency'

export const READ_LATER_CACHE_KEY = 'shiori.library.read-later.v1'
export const RECENCY_CACHE_KEY = 'shiori.library.recency.v1'

const read = (key: string): unknown => {
	try {
		const stored = globalThis.localStorage?.getItem(key)
		return stored ? JSON.parse(stored) : undefined
	} catch {
		return undefined
	}
}

const write = (key: string, value: unknown): void => {
	try {
		globalThis.localStorage?.setItem(key, JSON.stringify(value))
	} catch {
		// Storage can be disabled or full; cached library data is best-effort.
	}
}

export const readCachedReadLater = (): ReadLaterState | undefined =>
	parseCachedReadLaterState(read(READ_LATER_CACHE_KEY))

export const writeCachedReadLater = (state: ReadLaterState): void =>
	write(READ_LATER_CACHE_KEY, state)

export const readCachedRecency = (): Record<string, number> | undefined =>
	parseCachedRecency(read(RECENCY_CACHE_KEY))

export const writeCachedRecency = (values: Record<string, number>): void =>
	write(RECENCY_CACHE_KEY, values)
