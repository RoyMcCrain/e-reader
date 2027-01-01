import { isRecord } from '#lib/record.ts'

import { validBookFormat } from './book-format'
import { validBookMetadata } from './metadata'
import type { CloudBook } from './types'

export const validCloudBook = (value: unknown): value is CloudBook => {
	if (!isRecord(value)) return false
	return (
		typeof value.id === 'string' &&
		/^[a-f\d]{64}$/i.test(value.id) &&
		typeof value.name === 'string' &&
		validBookFormat(value.format) &&
		typeof value.size === 'number' &&
		Number.isFinite(value.size) &&
		value.size >= 0 &&
		validBookMetadata(value)
	)
}

const sameAuthors = (left: string[] | undefined, right: string[] | undefined) =>
	left === right ||
	(left !== undefined &&
		right !== undefined &&
		left.length === right.length &&
		left.every((author, index) => author === right[index]))

// CloudBook has a fixed wire shape; comparing the named fields avoids walking
// and allocating key arrays for thousands of rows on every storage catch-up.
export const sameBook = (left: CloudBook, right: CloudBook) => {
	if (left === right) return true
	return (
		left.id === right.id &&
		left.name === right.name &&
		left.format === right.format &&
		left.size === right.size &&
		left.series === right.series &&
		left.nameKana === right.nameKana &&
		left.seriesKana === right.seriesKana &&
		left.author === right.author &&
		sameAuthors(left.authors, right.authors) &&
		left.uploadedAt === right.uploadedAt &&
		left.hasCover === right.hasCover &&
		left.genre === right.genre
	)
}

// Checks the length first, so an empty store never walks a 5,000-book list.
export const sameBooksInOrder = (left: CloudBook[], right: CloudBook[]) =>
	left.length === right.length &&
	left.every((book, index) => sameBook(book, right[index]!))
