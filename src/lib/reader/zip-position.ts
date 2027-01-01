import { validBookId } from '#lib/book-id.ts'
import { validNonNegativeInteger } from '#lib/integer.ts'
import {
	readLocalBookRecords,
	writeLocalBookRecords,
} from '#lib/reader/local-book-records'

export const ZIP_POSITIONS_KEY = 'shiori.reader.zip-positions.v1'

interface ZipPosition {
	lead: number
	updatedAt: number
}
type ZipPositions = Record<string, ZipPosition>

const validPosition = (value: unknown): value is ZipPosition =>
	value !== null &&
	typeof value === 'object' &&
	validNonNegativeInteger((value as ZipPosition).lead) &&
	Number.isFinite((value as ZipPosition).updatedAt)

const readAll = (): ZipPositions =>
	readLocalBookRecords(ZIP_POSITIONS_KEY, validPosition)

export const loadZipLead = (
	bookId: string,
	count: number,
): number | undefined => {
	if (!validBookId(bookId) || !validNonNegativeInteger(count) || count <= 0)
		return undefined
	const saved = readAll()[bookId]
	if (!saved || !validNonNegativeInteger(saved.lead)) return undefined
	return Math.min(saved.lead, count - 1)
}

export const saveZipLead = (bookId: string, lead: number): void => {
	if (!validBookId(bookId) || !validNonNegativeInteger(lead)) return
	const positions = readAll()
	delete positions[bookId]
	positions[bookId] = { lead, updatedAt: Date.now() }
	writeLocalBookRecords(ZIP_POSITIONS_KEY, positions)
}
