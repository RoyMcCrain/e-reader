// public/sw.js duplicates these names; change them together.
export const sessionCoverCache = 'shiori-covers-v1'
export const pinnedCoverCache = 'shiori-pinned-covers-v1'

const coverPath = (bookId: string) => `/api/books/${bookId}/cover`

export const pinCover = async (bookId: string): Promise<void> => {
	if (typeof caches === 'undefined') return
	const path = coverPath(bookId)
	const response = await fetch(path, { credentials: 'same-origin' })
	if (
		!response.ok ||
		response.redirected ||
		!response.headers.get('content-type')?.startsWith('image/')
	) {
		await response.body?.cancel().catch(() => undefined)
		return
	}
	const cache = await caches.open(pinnedCoverCache)
	await cache.put(new Request(new URL(path, location.origin)), response)
}

export const unpinCover = async (bookId: string): Promise<void> => {
	if (typeof caches === 'undefined') return
	const path = coverPath(bookId)
	const cache = await caches.open(pinnedCoverCache)
	await cache.delete(new Request(new URL(path, location.origin)))
}

export const clearSessionCovers = async (): Promise<void> => {
	if (typeof caches === 'undefined') return
	await caches.delete(sessionCoverCache)
}
