import { validBookMetadata } from './metadata'
import type { CloudBook } from './types'

const isRecord = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const validCloudBook = (value: unknown): value is CloudBook => {
	if (!isRecord(value)) return false
	return (
		typeof value.id === 'string' &&
		/^[a-f\d]{64}$/i.test(value.id) &&
		typeof value.name === 'string' &&
		(value.format === 'epub' || value.format === 'zip') &&
		typeof value.size === 'number' &&
		Number.isFinite(value.size) &&
		value.size >= 0 &&
		validBookMetadata(value)
	)
}

const sameValue = (left: unknown, right: unknown) =>
	left === right || JSON.stringify(left) === JSON.stringify(right)

// Field order may differ between the network and storage, so books are compared field by field.
export const sameBook = (left: CloudBook, right: CloudBook) => {
	const a = left as unknown as Record<string, unknown>
	const b = right as unknown as Record<string, unknown>
	const keys = Object.keys(a)
	return (
		keys.length === Object.keys(b).length &&
		keys.every((key) => key in b && sameValue(a[key], b[key]))
	)
}

// Checks the length first, so an empty store never walks a 5,000-book list.
export const sameBooksInOrder = (left: CloudBook[], right: CloudBook[]) =>
	left.length === right.length &&
	left.every((book, index) => sameBook(book, right[index]!))
