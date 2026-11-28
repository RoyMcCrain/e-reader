import { sortBooks } from './bookshelf'
import type { CloudBook } from './types'

export const findNextBook = (books: CloudBook[], currentName: string) => {
	const current = books.find((book) => book.name === currentName)
	if (current?.series === undefined) return undefined
	const volumes = sortBooks(
		books.filter((book) => book.series === current.series),
		'title',
	)
	const index = volumes.findIndex((book) => book.id === current.id)
	return volumes[index + 1]
}
