import type {
	RemotePosition,
	SavedPosition,
	SendingPosition,
} from '#lib/reader/position-types'

export const validCFI = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.length <= 4096 &&
	/^epubcfi\(.+\)$/u.test(value)
export const validId = (value: unknown): value is string =>
	typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value)
const validRevision = (value: unknown): value is number =>
	Number.isSafeInteger(value) && (value as number) >= 0
const validMutation = (value: unknown): value is string =>
	typeof value === 'string' &&
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
		value,
	)
export const validRemote = (value: unknown): value is RemotePosition => {
	if (!value || typeof value !== 'object') return false
	const row = value as Record<string, unknown>
	return (
		validCFI(row.cfi) &&
		validRevision(row.revision) &&
		validMutation(row.mutationId)
	)
}
const parseSending = (value: unknown): SendingPosition | undefined => {
	if (!value || typeof value !== 'object') return undefined
	const row = value as Record<string, unknown>
	if (
		!validCFI(row.cfi) ||
		!validMutation(row.mutationId) ||
		!validRevision(row.baseRevision)
	)
		return undefined
	return {
		cfi: row.cfi,
		mutationId: row.mutationId,
		baseRevision: row.baseRevision,
	}
}
const validSavedCore = (
	bookId: string,
	row: Record<string, unknown>,
): row is Record<string, unknown> & {
	cfi: string
	revision: number
	baseRevision: number
	mutationId: string
	pending: boolean
} =>
	row.bookId === bookId &&
	validCFI(row.cfi) &&
	validRevision(row.revision) &&
	validRevision(row.baseRevision) &&
	validMutation(row.mutationId) &&
	typeof row.pending === 'boolean'
const parseConflict = (value: unknown): RemotePosition | null | undefined => {
	if (value === undefined || value === null) return value
	return validRemote(value) ? value : undefined
}
const savedExtras = (row: Record<string, unknown>) => {
	const sending =
		row.sending === undefined ? undefined : parseSending(row.sending)
	const conflict = parseConflict(row.conflict)
	if (
		(row.sending !== undefined && !sending) ||
		(row.conflict !== undefined && conflict === undefined)
	)
		return undefined
	return {
		...(sending ? { sending } : {}),
		...(conflict !== undefined ? { conflict } : {}),
	}
}
export const parseSaved = (
	bookId: string,
	value: unknown,
): SavedPosition | undefined => {
	if (!value || typeof value !== 'object') return undefined
	const row = value as Record<string, unknown>
	if (!validSavedCore(bookId, row)) return undefined
	const extras = savedExtras(row)
	if (!extras) return undefined
	return {
		bookId,
		cfi: row.cfi,
		revision: row.revision,
		baseRevision: row.baseRevision,
		mutationId: row.mutationId,
		pending: row.pending,
		...extras,
	}
}
export const parsePositionBody = (body: unknown): RemotePosition | null => {
	if (!body || typeof body !== 'object' || !('position' in body))
		throw new Error('Invalid position response')
	const value = (body as { position: unknown }).position
	if (value !== null && !validRemote(value))
		throw new Error('Invalid remote position')
	return value
}
