import { useMemo } from 'react'

import { useReadLaterSources } from '#components/library/library-sources'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import { mergeReadLater } from '#lib/library/read-later'
import type { SavedBook, SavedSeries } from '#lib/library/read-later'
import { readLaterStore } from '#lib/library/read-later-store'
import type {
	BookMutationResult,
	SeriesMutationResult,
} from '#lib/library/read-later-store'
import type { CloudBook } from '#lib/library/types'

const offlineSaveFailed =
	'オフライン保存に失敗しました。通信状況を確認して、もう一度お試しください。'
const removeSaveFailed =
	'後で読むの削除に失敗しました。通信状況を確認して、もう一度お試しください。'
const seriesSaveFailed =
	'シリーズを後で読むに保存できませんでした。通信状況を確認して、もう一度お試しください。'
const seriesRemoveFailed =
	'シリーズを後で読むから削除できませんでした。通信状況を確認して、もう一度お試しください。'

// Saves are the union of the server list and IndexedDB; the latest book list is merged in render.
// Saves appear before their network/download work finishes; failures roll the shared store back.
export const useOfflineSaves = (
	books: CloudBook[],
	setDownloadError: (message: string) => void,
) => {
	const { sources, ready, reload: reloadSaves } = useReadLaterSources()
	const merged = useMemo(
		() =>
			sources
				? mergeReadLater(books, sources)
				: { books: [] as SavedBook[], series: [] as SavedSeries[] },
		[books, sources],
	)
	const savedBooks = merged.books
	const savedSeries = merged.series
	const settleBook = (
		action: () => Promise<BookMutationResult>,
		failure: string,
	) => {
		setDownloadError('')
		void action().then((result) => {
			if (result === 'failed' || result === 'partial') setDownloadError(failure)
		})
	}
	const removeSave = (bookId: string) =>
		settleBook(() => readLaterStore.removeBook(bookId), removeSaveFailed)
	const saveBook = (book: CloudBook) =>
		settleBook(() => readLaterStore.saveBook(book), offlineSaveFailed)
	const settleSeries = (
		action: () => Promise<SeriesMutationResult>,
		failure: string,
	) => {
		setDownloadError('')
		void action().then((result) => {
			if (result === 'failed') setDownloadError(failure)
		})
	}
	const toggleSeries = (name: string) => {
		const series = parseReadLaterSeriesName(name)
		if (series === undefined) return
		const saved = savedSeries.some((entry) => entry.series === series)
		settleSeries(
			saved
				? () => readLaterStore.removeSeries(series)
				: () => readLaterStore.saveSeries(series),
			saved ? seriesRemoveFailed : seriesSaveFailed,
		)
	}
	const removeSeries = (name: string) => {
		const series = parseReadLaterSeriesName(name)
		if (series === undefined) return
		settleSeries(() => readLaterStore.removeSeries(series), seriesRemoveFailed)
	}
	const toggleSave = (book: CloudBook) => {
		if (savedBooks.some((save) => save.bookId === book.id)) removeSave(book.id)
		else saveBook(book)
	}
	return {
		savedBooks,
		savedSeries,
		ready,
		toggleSave,
		removeSave,
		toggleSeries,
		removeSeries,
		reloadSaves,
	}
}
