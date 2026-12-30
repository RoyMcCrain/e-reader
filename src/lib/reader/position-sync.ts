import { validBookId } from '#lib/book-id.ts'
import {
	loadPosition,
	pendingPositionBookIds,
	selectSnapshot,
	updateAck,
	updateConflict,
} from '#lib/reader/position-store'
import type {
	RemotePosition,
	SendingPosition,
	SyncStatus,
} from '#lib/reader/position-types'
import { parsePositionBody } from '#lib/reader/position-validation'

export const flushPendingPositions = async (): Promise<void> => {
	for (const bookId of await pendingPositionBookIds()) {
		const status = await syncPosition(bookId)
		if (status === 'auth') return
	}
}

const requestOptions = () => ({
	credentials: 'same-origin' as RequestCredentials,
	cache: 'no-store' as RequestCache,
	headers: { 'X-Requested-With': 'XMLHttpRequest' },
	signal: AbortSignal.timeout(10000),
})
export const fetchRemotePosition = async (
	bookId: string,
): Promise<RemotePosition | null> => {
	if (!validBookId(bookId)) throw new Error('Invalid book id')
	const response = await fetch(
		`/api/reading-positions/${bookId}`,
		requestOptions(),
	)
	if (response.status === 401 || response.status === 403)
		throw new Error('auth')
	if (
		!response.ok ||
		response.redirected ||
		!response.headers.get('content-type')?.includes('application/json')
	)
		throw new Error(`HTTP ${response.status}`)
	return parsePositionBody(await response.json())
}

const parseResponsePosition = async (
	response: Response,
): Promise<RemotePosition | null | undefined> => {
	try {
		return parsePositionBody(await response.json())
	} catch {
		return undefined
	}
}
const validJsonResponse = (response: Response) =>
	!response.redirected &&
	response.headers.get('content-type')?.includes('application/json')
const handleConflict = async (
	bookId: string,
	snapshot: SendingPosition,
	response: Response,
): Promise<SyncStatus> => {
	if (!validJsonResponse(response)) return 'pending'
	const conflict = await parseResponsePosition(response)
	if (conflict === undefined) return 'pending'
	await updateConflict(bookId, snapshot, conflict)
	return 'conflict'
}
const handleAcknowledgement = async (
	bookId: string,
	snapshot: SendingPosition,
	response: Response,
): Promise<SyncStatus> => {
	if (!response.ok || !validJsonResponse(response)) return 'pending'
	const ack = await parseResponsePosition(response)
	if (!ack) return 'pending'
	return (await updateAck(bookId, snapshot, ack)) ? 'synced' : 'pending'
}
const transmit = async (
	bookId: string,
	snapshot: SendingPosition,
): Promise<SyncStatus> => {
	let response: Response
	try {
		const options = requestOptions()
		response = await fetch(`/api/reading-positions/${bookId}`, {
			...options,
			method: 'PUT',
			headers: {
				...options.headers,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(snapshot),
		})
	} catch {
		return 'pending'
	}
	if (response.status === 401 || response.status === 403) return 'auth'
	if (response.status === 409) return handleConflict(bookId, snapshot, response)
	return handleAcknowledgement(bookId, snapshot, response)
}
const queues = new Map<string, Promise<SyncStatus>>()
const flush = async (bookId: string): Promise<SyncStatus> => {
	let status: SyncStatus = 'synced'
	for (let count = 0; count < 4; count++) {
		const snapshot = await selectSnapshot(bookId)
		if (!snapshot) {
			const current = await loadPosition(bookId)
			return current?.conflict !== undefined ? 'conflict' : status
		}
		status = await transmit(bookId, snapshot)
		if (status !== 'synced') return status
	}
	return (await loadPosition(bookId))?.pending ? 'pending' : 'synced'
}
export const syncPosition = (bookId: string): Promise<SyncStatus> => {
	if (!validBookId(bookId)) return Promise.resolve('pending')
	const previous = queues.get(bookId) ?? Promise.resolve('synced' as SyncStatus)
	const task = previous
		.catch(() => 'pending' as SyncStatus)
		.then(() => flush(bookId))
	queues.set(bookId, task)
	const clearQueue = () => {
		if (queues.get(bookId) === task) queues.delete(bookId)
	}
	void task.then(clearQueue, clearQueue)
	return task
}
