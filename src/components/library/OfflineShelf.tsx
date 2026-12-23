import { Link } from '@tanstack/react-router'

import { BookCover } from '#components/library/BookCard'
import { filterBooks } from '#lib/library/bookshelf'
import type { GenreFilter } from '#lib/library/genres'
import type { SavedBook, SavedSeries } from '#lib/library/read-later'
import type { ReadingStatuses, StatusFilter } from '#lib/library/reading-status'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Bookshelf.module.css'

interface OfflineShelfProps {
	savedBooks: SavedBook[]
	savedSeries: SavedSeries[]
	busyId: string
	onOpenSave: (save: SavedBook) => void
	onRemoveSave: (id: string) => void
	onRemoveSeries: (series: string) => void
	query: string
	genre: GenreFilter
	status: StatusFilter
	statuses?: ReadingStatuses
}

const toCloudBook = (save: SavedBook): CloudBook => ({
	id: save.bookId,
	name: save.name,
	format: save.format,
	size: save.size,
	genre: save.genre,
	series: save.series,
	author: save.author,
	authors: save.authors,
})

export const OfflineShelf = ({
	savedBooks,
	savedSeries,
	busyId,
	onOpenSave,
	onRemoveSave,
	onRemoveSeries,
	query,
	genre,
	status,
	statuses,
}: OfflineShelfProps) => {
	const filters = { query, format: 'all', genre, status, statuses } as const
	const matchedIds = new Set(
		filterBooks(savedBooks.map(toCloudBook), filters).map((book) => book.id),
	)
	const visibleSaves = savedBooks.filter((save) => matchedIds.has(save.bookId))
	const visibleSeries = savedSeries.filter(
		(entry) => filterBooks(entry.books, filters).length > 0,
	)
	if (visibleSaves.length === 0 && visibleSeries.length === 0) return null
	return (
		<section className={styles.section} aria-labelledby="offline-heading">
			<h2 id="offline-heading">後で読む</h2>
			<ul className={styles.grid}>
				{visibleSeries.map((entry) => (
					<li key={`series:${entry.series}`}>
						<Link
							className={styles.book}
							to="/bookshelf/series"
							search={{ name: entry.series, from: '/bookshelf' }}
							aria-label={entry.series}
						>
							{entry.books[0] ? (
								<BookCover book={entry.books[0]} title={entry.series} />
							) : (
								<span className={styles.cardTitle}>{entry.series}</span>
							)}
						</Link>
						<button
							type="button"
							className={styles.removeButton}
							aria-label={`${entry.series}シリーズを後で読むから削除`}
							onClick={() => onRemoveSeries(entry.series)}
						>
							削除
						</button>
					</li>
				))}
				{visibleSaves.map((save) => (
					<li key={save.bookId}>
						<button
							type="button"
							className={styles.book}
							aria-label={`${save.name}、${save.format.toUpperCase()}`}
							disabled={Boolean(busyId)}
							onClick={() => onOpenSave(save)}
						>
							<BookCover
								book={{
									id: save.bookId,
									name: save.name,
									format: save.format,
									size: save.size,
								}}
							/>
						</button>
						<button
							type="button"
							className={styles.removeButton}
							aria-label={`${save.name}を後で読むから削除`}
							disabled={Boolean(busyId)}
							onClick={() => onRemoveSave(save.bookId)}
						>
							削除
						</button>
					</li>
				))}
			</ul>
		</section>
	)
}
