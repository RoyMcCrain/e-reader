import { bookMimeType } from '#lib/library/book-format'
import type { CloudBook } from '#lib/library/types'

export const downloadBookFile = async (
	book: { id: string; name: string; format: CloudBook['format'] },
	signal?: AbortSignal,
): Promise<File> => {
	const response = await fetch(`/api/books/${encodeURIComponent(book.id)}`, {
		credentials: 'same-origin',
		signal,
	})
	const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
	if (!response.ok || !contentType.includes(bookMimeType(book.format))) {
		await response.body?.cancel()
		throw new Error('download')
	}
	const blob = await response.blob()
	return new File([blob], book.name, { type: bookMimeType(book.format) })
}
