import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import type { ReactNode } from 'react'

import { useOnDevice } from '#components/library/device-books'
import { Icon } from '#components/reader/Icon'
import { fileBaseName } from '#lib/library/file-name'
import type { SavedSeries } from '#lib/library/read-later'
import { statusLabels, statusOf } from '#lib/library/reading-status'
import type { BookStatus, ReadingStatuses } from '#lib/library/reading-status'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Bookshelf.module.css'

export const coverPalette = [
	'linear-gradient(145deg,var(--cover-1a),var(--cover-1b))',
	'linear-gradient(145deg,var(--cover-2a),var(--cover-2b))',
	'linear-gradient(145deg,var(--cover-3a),var(--cover-3b))',
	'linear-gradient(145deg,var(--cover-4a),var(--cover-4b))',
	'linear-gradient(145deg,var(--cover-5a),var(--cover-5b))',
]

export const statusIcons = {
	unread: 'circle',
	reading: 'clock',
	finished: 'check',
} as const

export interface BookActions {
	busyId: string
	openBook: (book: CloudBook) => void
	statuses?: ReadingStatuses
}

export const BookCover = ({
	book,
	title = book.name,
	status,
}: {
	book: CloudBook
	title?: string
	status?: BookStatus
}) => {
	const onDevice = useOnDevice(book.id)
	return (
		<>
			<span
				className={styles.cover}
				data-on-device={onDevice || undefined}
				style={{
					background: coverPalette[book.id.charCodeAt(0) % coverPalette.length],
				}}
			>
				{/* Hundreds of covers can load while scrolling; avoid one React render per image. */}
				<img
					key={book.id}
					className={styles.coverImage}
					src={`/api/books/${encodeURIComponent(book.id)}/cover`}
					alt=""
					loading="lazy"
					decoding="async"
					data-loaded="false"
					onLoad={(event) => {
						event.currentTarget.dataset.loaded = 'true'
					}}
				/>
				<span className={styles.spine} />
				{/* The fallback duplicates the title visually; keep it out of the accessibility tree. */}
				<span
					className={styles.coverTitle}
					aria-hidden="true"
					data-title={fileBaseName(book.name)}
				/>
				{status && (
					<span
						className={styles.statusBadge}
						data-status={status}
						aria-hidden="true"
					>
						<Icon name={statusIcons[status]} />
					</span>
				)}
			</span>
			<span className={styles.cardTitle}>{title}</span>
		</>
	)
}

export const BookshelfBook = ({
	book,
	busyId,
	openBook,
	statuses,
}: BookActions & { book: CloudBook }) => {
	const onDevice = useOnDevice(book.id)
	const descriptionId = useId()
	const status =
		statuses === undefined ? undefined : statusOf(statuses, book.id)
	return (
		<button
			className={styles.book}
			aria-label={`${book.name}、${book.format.toUpperCase()}${status ? `、${statusLabels[status]}` : ''}`}
			aria-describedby={onDevice ? descriptionId : undefined}
			disabled={Boolean(busyId)}
			onClick={() => openBook(book)}
		>
			<BookCover book={book} status={status} />
			{onDevice && (
				<span className={styles.srOnly} id={descriptionId}>
					端末に保存済み
				</span>
			)}
		</button>
	)
}

export interface SaveProps {
	savedIds?: Set<string>
	onToggleSave?: (book: CloudBook) => void
	savedSeries?: SavedSeries[]
	onToggleSeries?: (series: string) => void
}

const saveName = (book: CloudBook, saved: boolean) =>
	saved
		? `${book.name}の保存済みを取り消す`
		: `${book.name}を後で読むために保存`

export const SaveButton = ({
	book,
	saved,
	onToggle,
}: {
	book: CloudBook
	saved: boolean
	onToggle: (book: CloudBook) => void
}) => (
	<button
		type="button"
		data-icon-button
		className={
			saved
				? `${styles.roundIconButton} ${styles.roundIconButtonSaved}`
				: styles.roundIconButton
		}
		aria-label={saveName(book, saved)}
		onClick={() => onToggle(book)}
	>
		<Icon name="bookmark" />
	</button>
)

export const SeriesSaveButton = ({
	series,
	saved,
	onToggle,
	className,
}: {
	series: string
	saved: boolean
	onToggle: (series: string) => void
	className?: string
}) => (
	<button
		type="button"
		data-icon-button
		className={`${saved ? `${styles.roundIconButton} ${styles.roundIconButtonSaved}` : styles.roundIconButton} ${className ?? ''}`}
		aria-label={
			saved
				? `${series}シリーズの保存済みを取り消す`
				: `${series}シリーズを後で読むために保存`
		}
		onClick={() => onToggle(series)}
	>
		<Icon name="bookmark" />
	</button>
)

// The save button is a sibling of the card link/button, never nested inside it.
export const ShelfItem = ({
	book,
	savedIds,
	onToggleSave,
	children,
}: SaveProps & { book: CloudBook; children: ReactNode }) => (
	<li className={onToggleSave ? styles.cardCell : undefined}>
		{children}
		{onToggleSave && (
			<SaveButton
				book={book}
				saved={savedIds?.has(book.id) ?? false}
				onToggle={onToggleSave}
			/>
		)}
	</li>
)

export const SeriesBook = ({
	book,
	from = '/bookshelf',
	statuses,
}: {
	book: CloudBook
	from?: '/' | '/bookshelf'
	statuses?: ReadingStatuses
}) => {
	const onDevice = useOnDevice(book.id)
	const descriptionId = useId()
	const status =
		statuses === undefined ? undefined : statusOf(statuses, book.id)
	return (
		<Link
			className={styles.book}
			to="/bookshelf/series"
			search={{ name: book.series, from }}
			aria-label={`${book.name}、${book.format.toUpperCase()}${status ? `、${statusLabels[status]}` : ''}`}
			aria-describedby={onDevice ? descriptionId : undefined}
		>
			<BookCover book={book} status={status} />
			{onDevice && (
				<span className={styles.srOnly} id={descriptionId}>
					端末に保存済み
				</span>
			)}
		</Link>
	)
}
