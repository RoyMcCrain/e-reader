import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

import type {
	RemotePosition,
	SavedPosition,
	SendingPosition,
} from '#lib/reader/position-types'
import {
	parseSaved,
	validCFI,
	validId,
	validRemote,
} from '#lib/reader/position-validation'

interface PositionDatabase extends DBSchema {
	positions: { key: string; value: SavedPosition }
}

let connection: Promise<IDBPDatabase<PositionDatabase>> | undefined
const database = () => {
	if (typeof indexedDB === 'undefined')
		return Promise.reject(new Error('IndexedDB unavailable'))
	connection ??= openDB<PositionDatabase>('reader-positions', 1, {
		upgrade(db) {
			if (!db.objectStoreNames.contains('positions'))
				db.createObjectStore('positions', { keyPath: 'bookId' })
		},
		blocking() {
			void connection?.then((db) => db.close())
			connection = undefined
		},
		terminated() {
			connection = undefined
		},
	}).catch((error: unknown) => {
		connection = undefined
		throw error
	})
	return connection
}

export const loadPosition = async (
	bookId: string,
): Promise<SavedPosition | undefined> => {
	if (!validId(bookId)) return undefined
	const db = await database()
	return parseSaved(bookId, await db.get('positions', bookId))
}

const pendingBookId = (value: unknown): string | undefined => {
	if (!value || typeof value !== 'object' || !('bookId' in value))
		return undefined
	if (!validId(value.bookId)) return undefined
	const saved = parseSaved(value.bookId, value)
	return saved?.pending && saved.conflict === undefined
		? saved.bookId
		: undefined
}
export const pendingPositionBookIds = async (): Promise<string[]> => {
	const db = await database()
	const rows = await db.getAll('positions')
	const bookIds: string[] = []
	for (const value of rows) {
		const bookId = pendingBookId(value)
		if (bookId) bookIds.push(bookId)
	}
	return bookIds
}

const preservedFields = (existing?: SavedPosition) => ({
	...(existing?.conflict !== undefined ? { conflict: existing.conflict } : {}),
	...(existing?.sending ? { sending: existing.sending } : {}),
})
const updatedRecord = (
	bookId: string,
	cfi: string,
	existing?: SavedPosition,
): SavedPosition => ({
	bookId,
	cfi,
	revision: existing?.revision ?? 0,
	baseRevision: existing?.baseRevision ?? existing?.revision ?? 0,
	mutationId: crypto.randomUUID(),
	pending: true,
	...preservedFields(existing),
})
const saveInTransaction = async (bookId: string, cfi: string) => {
	const db = await database()
	const tx = db.transaction('positions', 'readwrite')
	const existing = parseSaved(bookId, await tx.store.get(bookId))
	if (existing?.cfi !== cfi) {
		await tx.store.put(updatedRecord(bookId, cfi, existing))
	}
	await tx.done
}
export const savePosition = async (
	bookId: string,
	cfi: string,
): Promise<void> => {
	if (!validId(bookId) || !validCFI(cfi)) throw new Error('Invalid position')
	await saveInTransaction(bookId, cfi)
}

const hasSnapshot = (
	row: SavedPosition | undefined,
	snapshot: SendingPosition,
) =>
	row?.sending?.cfi === snapshot.cfi &&
	row.sending.mutationId === snapshot.mutationId &&
	row.sending.baseRevision === snapshot.baseRevision
export const selectSnapshot = async (bookId: string) => {
	const db = await database()
	const tx = db.transaction('positions', 'readwrite')
	const row = parseSaved(bookId, await tx.store.get(bookId))
	if (!row?.pending || row.conflict !== undefined) {
		await tx.done
		return undefined
	}
	const sending = row.sending ?? {
		cfi: row.cfi,
		mutationId: row.mutationId,
		baseRevision: row.baseRevision,
	}
	if (!row.sending) await tx.store.put({ ...row, sending })
	await tx.done
	return sending
}
export const updateAck = async (
	bookId: string,
	snapshot: SendingPosition,
	ack: RemotePosition,
): Promise<boolean> => {
	if (
		ack.cfi !== snapshot.cfi ||
		ack.mutationId !== snapshot.mutationId ||
		ack.revision !== snapshot.baseRevision + 1
	)
		return false
	const db = await database()
	const tx = db.transaction('positions', 'readwrite')
	const row = parseSaved(bookId, await tx.store.get(bookId))
	if (hasSnapshot(row, snapshot) && row) {
		await tx.store.put({
			...row,
			revision: ack.revision,
			baseRevision: ack.revision,
			pending: row.mutationId !== snapshot.mutationId,
			sending: undefined,
		})
	}
	await tx.done
	return hasSnapshot(row, snapshot)
}
export const updateConflict = async (
	bookId: string,
	snapshot: SendingPosition,
	conflict: RemotePosition | null,
) => {
	const db = await database()
	const tx = db.transaction('positions', 'readwrite')
	const row = parseSaved(bookId, await tx.store.get(bookId))
	if (hasSnapshot(row, snapshot) && row)
		await tx.store.put({ ...row, sending: undefined, conflict, pending: true })
	await tx.done
}

const mutationMatches = (
	current: SavedPosition | undefined,
	expectedMutationId: string | undefined,
) =>
	expectedMutationId === undefined
		? !current
		: current?.mutationId === expectedMutationId
const canAdoptRemote = (
	current: SavedPosition | undefined,
	remote: RemotePosition,
	expectedMutationId: string | undefined,
) => {
	const isClean =
		!current ||
		(!current.pending && !current.sending && current.conflict === undefined)
	const isNotOlder = !current || remote.revision >= current.revision
	return mutationMatches(current, expectedMutationId) && isClean && isNotOlder
}
export const adoptRemotePosition = async (
	bookId: string,
	remote: RemotePosition,
	expectedMutationId?: string,
): Promise<boolean> => {
	if (!validId(bookId) || !validRemote(remote)) return false
	const db = await database()
	const tx = db.transaction('positions', 'readwrite')
	const current = parseSaved(bookId, await tx.store.get(bookId))
	if (!canAdoptRemote(current, remote, expectedMutationId)) {
		await tx.done
		return false
	}
	await tx.store.put({
		bookId,
		cfi: remote.cfi,
		revision: remote.revision,
		baseRevision: remote.revision,
		mutationId: remote.mutationId,
		pending: false,
	})
	await tx.done
	return true
}
export const chooseLocalPosition = async (bookId: string): Promise<void> => {
	if (!validId(bookId)) return
	const db = await database()
	const tx = db.transaction('positions', 'readwrite')
	const row = parseSaved(bookId, await tx.store.get(bookId))
	if (row?.conflict !== undefined) {
		const baseRevision = row.conflict?.revision ?? 0
		await tx.store.put({
			...row,
			baseRevision,
			mutationId: crypto.randomUUID(),
			pending: true,
			conflict: undefined,
			sending: undefined,
		})
	}
	await tx.done
}
const validRemoteChoice = (bookId: string, remote?: RemotePosition) =>
	validId(bookId) && (remote === undefined || validRemote(remote))
const expectedRemoteMutationMatches = (
	row: SavedPosition | undefined,
	expectedMutationId: string | undefined,
) => expectedMutationId === undefined || row?.mutationId === expectedMutationId
const canChooseRemotePosition = (
	row: SavedPosition | undefined,
	selected: RemotePosition,
) => !row?.sending && (!row || selected.revision >= row.revision)

export const chooseRemotePosition = async (
	bookId: string,
	remote?: RemotePosition,
	expectedMutationId?: string,
): Promise<string | undefined> => {
	if (!validRemoteChoice(bookId, remote)) return undefined
	const db = await database()
	const tx = db.transaction('positions', 'readwrite')
	const row = parseSaved(bookId, await tx.store.get(bookId))
	if (!expectedRemoteMutationMatches(row, expectedMutationId)) {
		await tx.done
		return undefined
	}
	const selected = remote ?? row?.conflict ?? undefined
	if (!selected || !canChooseRemotePosition(row, selected)) {
		await tx.done
		return undefined
	}
	await tx.store.put({
		bookId,
		cfi: selected.cfi,
		revision: selected.revision,
		baseRevision: selected.revision,
		mutationId: selected.mutationId,
		pending: false,
	})
	await tx.done
	return selected.cfi
}
