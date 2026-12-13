import { downloadBookFile } from '#lib/library/book-file'
import { loadOfflineFile } from '#lib/library/offline-books'
import type { CloudBook } from '#lib/library/types'

export const downloadFailedMessage =
	'本をダウンロードできませんでした。通信状況を確認して、もう一度お試しください。'

interface OpenCloudBookOptions {
	book: CloudBook
	signal: AbortSignal
	setFile: (file: File) => void
	setDownloadError: (message: string) => void
}

export const openCloudBookFile = async ({
	book,
	signal,
	setFile,
	setDownloadError,
}: OpenCloudBookOptions) => {
	let file: File | undefined
	try {
		file = await downloadBookFile(book, signal)
	} catch {
		if (signal.aborted) return
	}
	if (file) {
		if (!signal.aborted) setFile(file)
		return
	}
	const saved = await loadOfflineFile(book.id).catch(() => undefined)
	if (signal.aborted) return
	if (saved) setFile(saved)
	else setDownloadError(downloadFailedMessage)
}
