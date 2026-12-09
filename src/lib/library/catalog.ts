import { QueryClient } from '@tanstack/query-core'

import { notifyCatalogDenied } from './catalog-access'
import { validBookMetadata } from './metadata'
import type { CloudBook } from './types'
import { waitForCatalog } from './wait-for-catalog'

export type CatalogError = 'auth' | 'offline' | 'unavailable'
export type CatalogResult =
	| { ok: true; books: CloudBook[] }
	| { ok: false; error: CatalogError }

// Opaque per-session fingerprint the server returns on HEAD, GET, and PATCH.
export const sessionHeader = 'X-Library-Session'
const endpoint = '/api/books'
const queryKey = ['library', 'books'] as const
// A cached list is reused only inside this window, and only after HEAD matches.
const staleTime = 30_000

interface Snapshot {
	books: CloudBook[]
	stamp?: string
}

interface CatalogCache {
	client: QueryClient
	// Bumped only by retirements and commits, so earlier reads and saves never write back.
	generation: number
	// Set when a denial or failure retired the list; older reads report it instead of re-fetching.
	blocked?: CatalogError
}

type Loaded =
	| { ok: true; books: CloudBook[]; stamp?: string }
	| { ok: false; error: CatalogError }

const isRecord = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const validId = (id: unknown) =>
	typeof id === 'string' && /^[a-f\d]{64}$/i.test(id)
const validFormat = (format: unknown) => format === 'epub' || format === 'zip'
const validSize = (size: unknown) =>
	typeof size === 'number' && Number.isFinite(size) && size >= 0
const validBook = (value: unknown): value is CloudBook => {
	if (!isRecord(value)) return false
	const book = value
	return (
		validId(book.id) &&
		typeof book.name === 'string' &&
		validFormat(book.format) &&
		validSize(book.size) &&
		validBookMetadata(book)
	)
}

export const booksFromResponse = (value: unknown): CloudBook[] => {
	if (!isRecord(value) || !Array.isArray(value.books))
		throw new Error('Invalid book list response')
	return value.books.filter(validBook)
}

// Strict variant for committed writes: any malformed entry rejects the whole list.
export const strictBooksFromResponse = (
	value: unknown,
): CloudBook[] | undefined => {
	if (!isRecord(value) || !Array.isArray(value.books)) return undefined
	return value.books.every(validBook) ? (value.books as CloudBook[]) : undefined
}

const errorOf = (response: Response): CatalogError | undefined => {
	if (response.redirected || response.status === 401 || response.status === 403)
		return 'auth'
	if (response.status === 503) return 'unavailable'
	return response.ok ? undefined : 'offline'
}

// Browser code shares one cache; server renders get a throwaway client so no request state persists.
let browserCache: CatalogCache | undefined
const cacheFor = (): CatalogCache => {
	if (typeof window === 'undefined')
		return { client: new QueryClient(), generation: 0 }
	browserCache ??= { client: new QueryClient(), generation: 0 }
	return browserCache
}

export const catalogGeneration = () => cacheFor().generation

const send = (method: 'GET' | 'HEAD', signal: AbortSignal) =>
	fetch(endpoint, {
		method,
		credentials: 'same-origin',
		cache: 'no-store',
		signal,
	})

const loadList = async (signal: AbortSignal): Promise<Loaded> => {
	const response = await send('GET', signal)
	const error = errorOf(response)
	if (error) {
		await response.body?.cancel().catch(() => undefined)
		return { ok: false, error }
	}
	const books = booksFromResponse(await response.json())
	return {
		ok: true,
		books,
		stamp: response.headers.get(sessionHeader) || undefined,
	}
}

// Drops the cached list and advances the generation so overlapping reads cannot write it back.
const retire = (cache: CatalogCache, blocked?: CatalogError) => {
	cache.generation += 1
	cache.blocked = blocked
	cache.client.removeQueries({ queryKey })
	if (blocked === 'auth') notifyCatalogDenied()
}

// An overlapping read that resumes after retirement fails closed on a denial, otherwise re-reads.
const resumeAfterRetire = (cache: CatalogCache, signal: AbortSignal) =>
	cache.blocked
		? ({ ok: false, error: cache.blocked } as const)
		: readCatalog(signal)

// Any failure drops the cached list so an old result can never be shown after it.
// Concurrent loads share one GET per generation, so they all receive the same outcome.
const fetchFresh = async (
	cache: CatalogCache,
	signal: AbortSignal,
): Promise<CatalogResult> => {
	const generation = cache.generation
	signal.throwIfAborted()
	// Let concurrent screens share the transfer, not each other's abort signal.
	const pending = cache.client
		.fetchQuery({
			queryKey: [...queryKey, 'GET', generation],
			queryFn: ({ signal: shared }) => loadList(shared),
			gcTime: 0,
			retry: false,
			networkMode: 'always',
		})
		.catch(() => ({ ok: false, error: 'offline' }) as const)
	const loaded = await waitForCatalog(pending, signal)
	signal.throwIfAborted()
	if (generation !== cache.generation) return resumeAfterRetire(cache, signal)
	if (!loaded.ok) {
		retire(cache, loaded.error)
		return loaded
	}
	const previous = cache.client.getQueryData<Snapshot>(queryKey)
	// An expired snapshot skips HEAD; a new GET may be the first sign of a session change.
	if (previous && previous.stamp !== loaded.stamp) cache.generation += 1
	cache.blocked = undefined
	cache.client.setQueryData<Snapshot>(queryKey, {
		books: loaded.books,
		stamp: loaded.stamp,
	})
	return { ok: true, books: loaded.books }
}

// Only a list that carries a session stamp and is still fresh can be reused.
const reusableSnapshot = (cache: CatalogCache) => {
	const query = cache.client.getQueryCache().find<Snapshot>({ queryKey })
	const snapshot = query?.state.data
	if (query?.isStaleByTime(staleTime) || snapshot?.stamp === undefined)
		return undefined
	return { books: snapshot.books, stamp: snapshot.stamp }
}

type SessionCheck = 'same' | 'changed' | CatalogError

// HEAD runs the same access check as GET without touching storage. Denials and network errors fail closed.
const checkSession = async (
	stamp: string,
	signal: AbortSignal,
): Promise<SessionCheck> => {
	let response: Response
	try {
		response = await send('HEAD', signal)
	} catch (error) {
		if (signal.aborted) throw error
		return 'offline'
	}
	const error = errorOf(response)
	if (error) return error
	return response.headers.get(sessionHeader) === stamp ? 'same' : 'changed'
}

// Rejects only when the signal aborts; every other failure is a CatalogResult.
export const readCatalog = async (
	signal: AbortSignal,
): Promise<CatalogResult> => {
	const cache = cacheFor()
	const generation = cache.generation
	const reusable = reusableSnapshot(cache)
	if (reusable) {
		const check = await checkSession(reusable.stamp, signal)
		if (generation !== cache.generation) return resumeAfterRetire(cache, signal)
		if (check === 'same') {
			signal.throwIfAborted()
			return { ok: true, books: reusable.books }
		}
		if (check !== 'changed') {
			retire(cache, check)
			return { ok: false, error: check }
		}
		retire(cache)
	}
	return fetchFresh(cache, signal)
}

// A confirmed server list from a successful edit; reads that began earlier stop writing.
export const commitCatalog = (
	books: CloudBook[],
	stamp: string | undefined,
) => {
	const cache = cacheFor()
	cache.generation += 1
	cache.blocked = undefined
	cache.client.setQueryData<Snapshot>(queryKey, { books, stamp })
}

// Auth denial drops the list so the next read cannot show it.
export const clearCatalog = (reason?: CatalogError) =>
	retire(cacheFor(), reason)
