import { startTiming } from '#lib/performance'
import { knownBookId } from '#lib/reader/book-id'
export type {
	RemotePosition,
	SavedPosition,
	SyncStatus,
} from '#lib/reader/position-types'
export {
	adoptRemotePosition,
	chooseLocalPosition,
	chooseRemotePosition,
	loadPosition,
	savePosition,
} from '#lib/reader/position-store'
export {
	fetchRemotePosition,
	flushPendingPositions,
	syncPosition,
} from '#lib/reader/position-sync'

export const hashBook = async (file: File): Promise<string> => {
	const known = knownBookId(file)
	if (known) return known
	if (!globalThis.crypto?.subtle) throw new Error('crypto unavailable')
	const done = startTiming('book.hash')
	const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
	const hash = Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, '0'),
	).join('')
	done()
	return hash
}
