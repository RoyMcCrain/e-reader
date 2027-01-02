import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

import { DownloadStatus } from '#components/DownloadStatus'
import { Bookshelf } from '#components/library/Bookshelf'
import {
	DeviceBooksProvider,
	deviceBookIdsOf,
} from '#components/library/device-books'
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
import { savedBookAsCloudBook } from '#lib/library/read-later'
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
	const savedIds = useMemo(
		() => new Set(savedBooks.map((save) => save.bookId)),
		[savedBooks],
	)
	const deviceBookIds = useMemo(() => deviceBookIdsOf(savedBooks), [savedBooks])
	// Every card below can tell whether its file is on this device.
	const onDevice = (screen: ReactNode) => (
		<DeviceBooksProvider bookIds={deviceBookIds}>{screen}</DeviceBooksProvider>
	)

	const openBook = useCallback(
		(book: CloudBook) => {
			if (cancelPending.current) return
			const actions: DownloadActions = {
				setBusyId,
				setDownloadError,
				setFile,
				setPendingBook: pendingReaderFor(presentation, setPendingBook),
			}
			void openCloudBook(book, actions, cancelPending)
		},
		[cancelPending, presentation, setFile, setPendingBook],
	)

	if (presentation === 'bookshelf')
		return onDevice(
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
				onOpenSave={(save) => openBook(savedBookAsCloudBook(save))}
			/>,
		)

	if (presentation === 'history')
		return onDevice(
			<History
				books={books}
				loading={loading}
				listError={listError}
				listNotice={listNotice}
				retry={retry}
				busyId={busyId}
				openBook={openBook}
				downloadError={downloadError}
			/>,
		)

	if (presentation === 'series')
		return onDevice(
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
			/>,
		)
	return onDevice(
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
			{busyId && <DownloadStatus />}
			{downloadError && (
				<p role="alert" className={styles.error}>
					{downloadError}
				</p>
			)}
		</section>,
	)
}
