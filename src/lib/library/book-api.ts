export const bookUrl = (bookId: string) =>
	`/api/books/${encodeURIComponent(bookId)}`

export const coverUrl = (bookId: string) => `${bookUrl(bookId)}/cover`
