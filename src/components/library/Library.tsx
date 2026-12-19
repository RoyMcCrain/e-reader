import { useState } from 'react'

import { Bookshelf } from '#components/library/Bookshelf'
import { History } from '#components/library/History'
import {
	openCloudBook,
	pendingReaderFor,
	releasePendingReader,
	type DownloadActions,
} from '#components/library/library-download'
import { useCatalogScreen } from '#components/library/library-sources'
import type { LibraryProps } from '#components/library/library-types'
import { LibraryBookList } from '#components/library/LibraryBookList'
import { LibraryState } from '#components/library/LibraryState'
import { SeriesDetails } from '#components/library/SeriesDetails'
import { useOfflineSaves } from '#components/library/use-offline-saves'
import { useReaderApp } from '#components/providers/ReaderProvider'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Library.module.css'

export const Library = ({
	cancelPending,
	presentation = 'list',
	seriesName,
	seriesTarget,
	seriesFrom,
}: LibraryProps) => {
	const { setFile, setPendingBook } = useReaderApp()
	// Unmount releases any pending reader, so none outlives the screen.
	const { books, loading, listError, listNotice, retry } = useCatalogScreen({
		release: releasePendingReader(cancelPending),
	})
	const [busyId, setBusyId] = useState('')
	const [downloadError, setDownloadError] = useState('')
	const {
		savedBooks,
		savedSeries,
		toggleSave,
		removeSave,
		toggleSeries,
		removeSeries,
		reloadSaves,
	} = useOfflineSaves(books, setDownloadError)
	const savedIds = new Set(savedBooks.map((save) => save.bookId))

	const actions: DownloadActions = {
		setBusyId,
		setDownloadError,
		setFile,
		setPendingBook: pendingReaderFor(presentation, setPendingBook),
	}
	const openBook = (book: CloudBook) => {
		if (!cancelPending.current) void openCloudBook(book, actions, cancelPending)
	}

	if (presentation === 'bookshelf')
		return (
			<Bookshelf
				books={books}
				loading={loading}
				listError={listError}
				listNotice={listNotice}
				retry={retry}
				busyId={busyId}
				openBook={openBook}
				downloadError={downloadError}
				seriesTarget={seriesTarget}
				savedIds={savedIds}
				savedSeries={savedSeries}
				onToggleSeries={toggleSeries}
				onRemoveSeries={removeSeries}
				onToggleSave={toggleSave}
				savedBooks={savedBooks}
				onRemoveSave={removeSave}
				onOpenSave={(save) =>
					openBook({
						id: save.bookId,
						name: save.name,
						format: save.format,
						size: save.size,
					})
				}
			/>
		)

	if (presentation === 'history')
		return (
			<History
				books={books}
				loading={loading}
				listError={listError}
				listNotice={listNotice}
				retry={retry}
				busyId={busyId}
				openBook={openBook}
				downloadError={downloadError}
			/>
		)

	if (presentation === 'series')
		return (
			<SeriesDetails
				books={books}
				seriesName={seriesName}
				seriesFrom={seriesFrom}
				loading={loading}
				listError={listError}
				listNotice={listNotice}
				retry={retry}
				busyId={busyId}
				openBook={openBook}
				downloadError={downloadError}
				savedSeries={savedSeries}
				toggleSeries={toggleSeries}
				savedIds={savedIds}
				toggleBookSave={toggleSave}
				onRenamed={() => {
					// The rename also moves the saved series on the server.
					void reloadSaves()
				}}
			/>
		)
	return (
		<section className={styles.library} aria-labelledby="library-heading">
			<h2 id="library-heading">本</h2>
			<LibraryState
				loading={loading}
				listError={listError}
				listNotice={listNotice}
				books={books}
				retry={retry}
			/>
			{!loading && !listError && (
				<LibraryBookList books={books} busyId={busyId} openBook={openBook} />
			)}
			{busyId && <output>本をダウンロードしています…</output>}
			{downloadError && (
				<p role="alert" className={styles.error}>
					{downloadError}
				</p>
			)}
		</section>
	)
}
