import { rememberBookId } from '#lib/book-id.ts'
import { bookUrl } from '#lib/library/book-api'
import { bookMimeType } from '#lib/library/book-format'
import type { CloudBook } from '#lib/library/types'
import { startTiming } from '#lib/performance'

export const downloadBookFile = async (
	book: Pick<CloudBook, 'id' | 'name' | 'format' | 'size'>,
	signal?: AbortSignal,
): Promise<File> => {
	const done = startTiming('book.download')
	const response = await fetch(bookUrl(book.id), {
		credentials: 'same-origin',
		signal,
	})
	const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
	if (!response.ok || !contentType.includes(bookMimeType(book.format))) {
		await response.body?.cancel()
		throw new Error('download')
	}
	const blob = await response.blob()
	done()
	const file = new File([blob], book.name, { type: bookMimeType(book.format) })
	// A size mismatch means the bytes differ from the catalog, so the reader must hash them.
	if (file.size === book.size) rememberBookId(file, book.id)
	return file
}
