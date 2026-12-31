const coverPalette = [
	'linear-gradient(145deg,var(--cover-1a),var(--cover-1b))',
	'linear-gradient(145deg,var(--cover-2a),var(--cover-2b))',
	'linear-gradient(145deg,var(--cover-3a),var(--cover-3b))',
	'linear-gradient(145deg,var(--cover-4a),var(--cover-4b))',
	'linear-gradient(145deg,var(--cover-5a),var(--cover-5b))',
]

export const coverColor = (bookId: string) =>
	coverPalette[bookId.charCodeAt(0) % coverPalette.length]

export const coverUrl = (bookId: string) =>
	`/api/books/${encodeURIComponent(bookId)}/cover`
