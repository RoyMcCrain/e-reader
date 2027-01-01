import { useCallback, useMemo } from 'react'

import { useReadLaterSources } from '#components/library/library-sources'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import { mergeSavedBooks, mergeSavedSeries } from '#lib/library/read-later'
import { readLaterStore } from '#lib/library/read-later-store'
import type {
	BookMutationResult,
	SeriesMutationResult,
} from '#lib/library/read-later-store'
import type { CloudBook } from '#lib/library/types'

type MutationResult = BookMutationResult | SeriesMutationResult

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
	const localSaves = sources?.local
	const remoteBooks = sources?.remote?.books
	const remoteSeries = sources?.remote?.series
	const hasSources = sources !== undefined
	const savedBooks = useMemo(
		() =>
			hasSources ? mergeSavedBooks(books, localSaves ?? [], remoteBooks) : [],
		[books, hasSources, localSaves, remoteBooks],
	)
	const savedSeries = useMemo(
		() => (hasSources ? mergeSavedSeries(books, remoteSeries ?? []) : []),
		[books, hasSources, remoteSeries],
	)
	const settleMutation = useCallback(
		(action: () => Promise<MutationResult>, failure: string) => {
			setDownloadError('')
			void action().then((result) => {
				if (result === 'failed' || result === 'partial')
					setDownloadError(failure)
			})
		},
		[setDownloadError],
	)
	const removeSave = useCallback(
		(bookId: string) =>
			settleMutation(() => readLaterStore.removeBook(bookId), removeSaveFailed),
		[settleMutation],
	)
	const saveBook = useCallback(
		(book: CloudBook) =>
			settleMutation(() => readLaterStore.saveBook(book), offlineSaveFailed),
		[settleMutation],
	)
	const toggleSeries = useCallback(
		(name: string) => {
			const series = parseReadLaterSeriesName(name)
			if (series === undefined) return
			const remote = readLaterStore.getSnapshot().sources?.remote
			const saved = mergeSavedSeries(books, remote?.series ?? []).some(
				(entry) => entry.series === series,
			)
			settleMutation(
				saved
					? () => readLaterStore.removeSeries(series)
					: () => readLaterStore.saveSeries(series),
				saved ? seriesRemoveFailed : seriesSaveFailed,
			)
		},
		[books, settleMutation],
	)
	const removeSeries = useCallback(
		(name: string) => {
			const series = parseReadLaterSeriesName(name)
			if (series === undefined) return
			settleMutation(
				() => readLaterStore.removeSeries(series),
				seriesRemoveFailed,
			)
		},
		[settleMutation],
	)
	const toggleSave = useCallback(
		(book: CloudBook) => {
			const sources = readLaterStore.getSnapshot().sources
			const saved =
				sources?.local.some((save) => save.bookId === book.id) ||
				sources?.remote?.books.some((save) => save.bookId === book.id) ||
				false
			if (saved) removeSave(book.id)
			else saveBook(book)
		},
		[removeSave, saveBook],
	)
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
