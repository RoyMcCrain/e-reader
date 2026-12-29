import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import type { ReactNode } from 'react'

import { useOnDevice } from '#components/library/device-books'
import { fileBaseName } from '#lib/library/file-name'
import type { SavedSeries } from '#lib/library/read-later'
import { statusLabels, statusOf } from '#lib/library/reading-status'
import type { ReadingStatuses } from '#lib/library/reading-status'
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
}: {
	book: CloudBook
	title?: string
}) => {
	const onDevice = useOnDevice(book.id)
	const coverUrl = `/api/books/${encodeURIComponent(book.id)}/cover`
	return (
		<>
			<span
				className={styles.cover}
				aria-hidden="true"
				data-on-device={onDevice || undefined}
				data-title={fileBaseName(book.name)}
				style={{
					background: coverPalette[book.id.charCodeAt(0) % coverPalette.length],
				}}
			>
				{/* Hundreds of covers can load while scrolling; hide only failures without one React render per successful image. */}
				<img
					key={book.id}
					className={styles.coverImage}
					src={coverUrl}
					srcSet={`${coverUrl}?width=240 240w, ${coverUrl}?width=320 320w, ${coverUrl} 400w`}
					sizes="(min-width: 1400px) 190px, (min-width: 1024px) 180px, (min-width: 640px) 120px, 140px"
					alt=""
					loading="lazy"
					decoding="async"
					onError={(event) => {
						event.currentTarget.hidden = true
					}}
				/>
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
	onFocus,
}: BookActions & { book: CloudBook; onFocus?: () => void }) => {
	const onDevice = useOnDevice(book.id)
	const descriptionId = useId()
	const status =
		statuses === undefined ? undefined : statusOf(statuses, book.id)
	return (
		<button
			className={styles.book}
			data-status={status}
			aria-label={`${book.name}、${book.format.toUpperCase()}${status ? `、${statusLabels[status]}` : ''}`}
			aria-describedby={onDevice ? descriptionId : undefined}
			disabled={Boolean(busyId)}
			onClick={() => openBook(book)}
			onFocus={onFocus}
		>
			<BookCover book={book} />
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
				? `${styles.roundIconButton} ${styles.saveIconButton} ${styles.roundIconButtonSaved}`
				: `${styles.roundIconButton} ${styles.saveIconButton}`
		}
		aria-label={saveName(book, saved)}
		onClick={() => onToggle(book)}
	/>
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
		className={`${saved ? `${styles.roundIconButton} ${styles.saveIconButton} ${styles.roundIconButtonSaved}` : `${styles.roundIconButton} ${styles.saveIconButton}`} ${className ?? ''}`}
		aria-label={
			saved
				? `${series}シリーズの保存済みを取り消す`
				: `${series}シリーズを後で読むために保存`
		}
		onClick={() => onToggle(series)}
	/>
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
			data-status={status}
			to="/bookshelf/series"
			search={{ name: book.series, from }}
			aria-label={`${book.name}、${book.format.toUpperCase()}${status ? `、${statusLabels[status]}` : ''}`}
			aria-describedby={onDevice ? descriptionId : undefined}
		>
			<BookCover book={book} />
			{onDevice && (
				<span className={styles.srOnly} id={descriptionId}>
					端末に保存済み
				</span>
			)}
		</Link>
	)
}
