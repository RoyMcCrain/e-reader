import { memo } from 'react'

import { DownloadStatus } from '#components/DownloadStatus'
import type { BookshelfContentProps } from '#components/library/bookshelf-types'
import {
	AllBooks,
	RecentBooks,
} from '#components/library/BookshelfBookSections'
import { LibraryState } from '#components/library/LibraryState'
import { OfflineShelf } from '#components/library/OfflineShelf'

import styles from '#components/library/Bookshelf.module.css'

export const BookshelfResults = memo(function BookshelfResults(
	props: BookshelfContentProps,
) {
	const {
		books,
		loading,
		listError,
		listNotice,
		retry,
		busyId,
		openBook,
		downloadError,
		filtered,
		sort,
		savedBooks,
		savedSeries,
		onOpenSave,
		onRemoveSave,
		onRemoveSeries,
		query,
		genre,
		status,
		statuses,
	} = props
	const save = {
		savedIds: props.savedIds,
		onToggleSave: props.onToggleSave,
		savedSeries: props.savedSeries,
		onToggleSeries: props.onToggleSeries,
	}
	return (
		<>
			<LibraryState
				loading={loading}
				listError={listError}
				listNotice={listNotice}
				retry={retry}
			/>
			{!loading && (savedBooks.length > 0 || savedSeries.length > 0) && (
				<OfflineShelf
					savedBooks={savedBooks}
					savedSeries={savedSeries}
					busyId={busyId}
					onOpenSave={onOpenSave}
					onRemoveSave={onRemoveSave}
					onRemoveSeries={onRemoveSeries}
					query={query}
					genre={genre}
					status={status}
					statuses={statuses}
				/>
			)}
			{!loading && !listError && (
				<>
					<div className={styles.shelves}>
						<AllBooks
							books={books}
							filtered={filtered}
							sort={sort}
							seriesTarget={props.seriesTarget}
							busyId={busyId}
							openBook={openBook}
							statuses={statuses}
							{...save}
						/>
						<RecentBooks
							books={filtered}
							busyId={busyId}
							openBook={openBook}
							statuses={statuses}
							{...save}
						/>
					</div>
				</>
			)}
			{busyId && <DownloadStatus />}
			{downloadError && <p role="alert">{downloadError}</p>}
		</>
	)
})
