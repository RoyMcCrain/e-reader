import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'

import {
	BookshelfBook,
	SaveButton,
	SeriesSaveButton,
} from '#components/library/BookCard'
import { Bookshelf } from '#components/library/Bookshelf'
import { History } from '#components/library/History'
import type { LibraryScreenProps } from '#components/library/library-screen'
import {
	useCatalogScreen,
	useRecency,
} from '#components/library/library-sources'
import { LibraryState } from '#components/library/LibraryState'
import { RelatedSeriesCarousel } from '#components/library/RelatedSeriesCarousel'
import { SeriesRename } from '#components/library/SeriesRename'
import { useOfflineSaves } from '#components/library/use-offline-saves'
import { useReaderApp } from '#components/providers/ReaderProvider'
import type { PendingBook } from '#components/providers/ReaderProvider'
import {
	latestReadBook,
	selectRelatedSeries,
	seriesAuthors,
	sortBooks,
} from '#lib/library/bookshelf'
import { fileBaseName } from '#lib/library/file-name'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import { openCloudBookFile } from '#lib/library/open-cloud-book'
import type { SavedSeries } from '#lib/library/read-later'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Library.module.css'

interface LibraryProps {
	cancelPending: RefObject<(() => void) | null>
	presentation?: 'list' | 'bookshelf' | 'series' | 'history'
	seriesName?: string
	seriesTarget?: string
	seriesFrom?: SeriesFrom
}

// Returns the release callback; it only runs on denial or unmount, never during render.
const releasePendingReader =
	(cancelPending: LibraryProps['cancelPending']) => () => {
		cancelPending.current?.()
		cancelPending.current = null
	}

const formatSize = (size: number) =>
	size < 1024 * 1024
		? `${Math.max(1, Math.round(size / 1024))} KB`
		: `${(size / (1024 * 1024)).toFixed(1)} MB`

interface BookListProps {
	books: CloudBook[]
	busyId: string
	openBook: (book: CloudBook) => void
}

const BookList = ({ books, busyId, openBook }: BookListProps) =>
	books.length > 0 ? (
		<ul className={styles.books}>
			{books.map((book) => (
				<li key={book.id}>
					<button
						className={styles.book}
						aria-label={`${book.name}、${book.format.toUpperCase()}、${formatSize(book.size)}`}
						disabled={Boolean(busyId)}
						onClick={() => openBook(book)}
					>
						<span className={styles.name}>{book.name}</span>
						<span className={styles.metadata}>
							{book.format.toUpperCase()} · {formatSize(book.size)}
						</span>
					</button>
				</li>
			))}
		</ul>
	) : null

interface DownloadActions {
	setBusyId: (id: string) => void
	setDownloadError: (message: string) => void
	setFile: (file: File) => void
	setPendingBook?: Dispatch<SetStateAction<PendingBook | undefined>>
}

// Only the bookshelf and series presentations show the pending reader.
const pendingReaderFor = (
	presentation: NonNullable<LibraryProps['presentation']>,
	setPendingBook: DownloadActions['setPendingBook'],
) =>
	presentation === 'bookshelf' || presentation === 'series'
		? setPendingBook
		: undefined

// Clears the pending reader only while it still belongs to this activation.
const clearPendingBook = (actions: DownloadActions, cancel: () => void) =>
	actions.setPendingBook?.((current) =>
		current?.cancel === cancel ? undefined : current,
	)

const openCloudBook = async (
	book: CloudBook,
	actions: DownloadActions,
	cancelPending: LibraryProps['cancelPending'],
) => {
	const controller = new AbortController()
	const cancel = () => {
		if (cancelPending.current !== cancel) return
		cancelPending.current = null
		controller.abort()
		actions.setBusyId('')
		clearPendingBook(actions, cancel)
	}
	// Claim synchronously so a second activation sees the claim before any await.
	cancelPending.current = cancel
	actions.setBusyId(book.id)
	actions.setDownloadError('')
	actions.setPendingBook?.({ name: book.name, cancel })
	try {
		await openCloudBookFile({
			book,
			signal: controller.signal,
			setFile: actions.setFile,
			setDownloadError: actions.setDownloadError,
		})
	} finally {
		if (cancelPending.current === cancel) cancelPending.current = null
		if (!controller.signal.aborted) {
			actions.setBusyId('')
			clearPendingBook(actions, cancel)
		}
	}
}

interface SeriesDetailsProps extends LibraryScreenProps {
	seriesName?: string
	seriesFrom?: '/' | '/bookshelf' | '/history'
	savedSeries: SavedSeries[]
	toggleSeries: (series: string) => void
	savedIds: Set<string>
	toggleBookSave: (book: CloudBook) => void
	onRenamed: (books: CloudBook[]) => void
}

const SeriesBookList = ({
	books,
	seriesName,
	loading,
	listError,
	busyId,
	openBook,
	latest,
	savedIds,
	toggleBookSave,
}: SeriesDetailsProps & { latest?: ReturnType<typeof latestReadBook> }) => {
	const title = seriesName ?? 'シリーズ未設定'
	if (loading || listError) return null
	if (!books.length) return <p>このシリーズの本は見つかりません。</p>
	return (
		<ul className={styles.books} aria-label={`${title}の収録本`}>
			{sortBooks(books, 'title').map((book) => (
				<li
					key={book.id}
					className={book.id === latest?.book.id ? styles.latest : undefined}
					aria-current={book.id === latest?.book.id ? 'true' : undefined}
				>
					<div className={styles.seriesBook}>
						<BookshelfBook book={book} busyId={busyId} openBook={openBook} />
						<SaveButton
							book={book}
							saved={savedIds.has(book.id)}
							onToggle={toggleBookSave}
						/>
					</div>
				</li>
			))}
		</ul>
	)
}

type SeriesFrom = '/' | '/bookshelf' | '/history'

const SeriesBackLink = ({ from, name }: { from?: SeriesFrom; name?: string }) =>
	from === '/' || from === '/history' ? (
		<Link to={from}>← 戻る</Link>
	) : (
		<Link to="/bookshelf" search={{ from: 'series', name }}>
			← 戻る
		</Link>
	)

// Read positions load on mount and again after the reader closes; a failed refetch keeps the previous marks.
const useLatestRead = (books: CloudBook[], ready: boolean) => {
	const { values } = useRecency({ keepPrevious: true, reloadOnClose: true })
	return ready && values ? latestReadBook(books, values) : undefined
}

const SeriesProgress = ({
	latest,
	busyId,
	openBook,
}: {
	latest?: ReturnType<typeof latestReadBook>
	busyId: string
	openBook: (book: CloudBook) => void
}) => {
	if (!latest) return null
	return (
		<button
			className={styles.resume}
			aria-label={`続きを読む、${latest.book.name}`}
			disabled={Boolean(busyId)}
			onClick={() => openBook(latest.book)}
		>
			続きを読む
			<span>{fileBaseName(latest.book.name)}</span>
		</button>
	)
}

const RelatedSeries = ({
	ready,
	books,
	seriesName,
	authors,
	seriesFrom,
}: {
	ready: boolean
	books: CloudBook[]
	seriesName?: string
	authors: string[]
	seriesFrom?: SeriesFrom
}) => {
	const entries = ready ? selectRelatedSeries(books, seriesName, authors) : []
	if (entries.length === 0) return null
	return (
		<section
			className={styles.related}
			aria-labelledby="related-series-heading"
		>
			<h2 id="related-series-heading">同じ著者の別シリーズ</h2>
			<RelatedSeriesCarousel entries={entries} from={seriesFrom} />
		</section>
	)
}

const SeriesHeading = ({
	title,
	seriesName,
	savedSeries,
	toggleSeries,
	seriesFrom,
	hasVolumes,
	onRenamed,
}: Pick<
	SeriesDetailsProps,
	'seriesName' | 'savedSeries' | 'toggleSeries' | 'seriesFrom' | 'onRenamed'
> & { title: string; hasVolumes: boolean }) => {
	const series = parseReadLaterSeriesName(seriesName)
	const canRename = seriesName !== undefined && hasVolumes
	return (
		<div className={styles.seriesHeading}>
			<h1>{title}</h1>
			{(canRename || series !== undefined) && (
				<div className={styles.seriesActions}>
					{canRename && (
						<SeriesRename
							series={seriesName}
							from={seriesFrom}
							onRenamed={onRenamed}
							className={styles.seriesAction}
						/>
					)}
					{series !== undefined && (
						<SeriesSaveButton
							series={series}
							className={styles.seriesAction}
							saved={savedSeries.some((entry) => entry.series === series)}
							onToggle={toggleSeries}
						/>
					)}
				</div>
			)}
		</div>
	)
}

const SeriesDetails = (props: SeriesDetailsProps) => {
	const {
		books,
		seriesName,
		loading,
		listError,
		retry,
		busyId,
		downloadError,
		seriesFrom,
	} = props

	const title = seriesName ?? 'シリーズ未設定'
	const selected = books.filter((book) => book.series === seriesName)
	const authorNames = seriesName === undefined ? [] : seriesAuthors(selected)
	const authors = authorNames.join('、')
	const ready = !loading && !listError
	const latest = useLatestRead(selected, ready)
	return (
		<main className={`${styles.library} ${styles.series}`}>
			<header className={styles.seriesBar}>
				<SeriesBackLink from={seriesFrom} name={seriesName} />
			</header>
			<SeriesHeading
				title={title}
				seriesName={seriesName}
				savedSeries={props.savedSeries}
				toggleSeries={props.toggleSeries}
				seriesFrom={seriesFrom}
				hasVolumes={selected.length > 0}
				onRenamed={props.onRenamed}
			/>
			{authors && <p>著者: {authors}</p>}
			{ready && <p>{selected.length} 冊</p>}
			<SeriesProgress
				latest={latest}
				busyId={busyId}
				openBook={props.openBook}
			/>
			<LibraryState
				loading={loading}
				listError={listError}
				books={books}
				retry={retry}
			/>
			<SeriesBookList {...props} books={selected} latest={latest} />
			<RelatedSeries
				ready={ready}
				books={books}
				seriesName={seriesName}
				authors={authorNames}
				seriesFrom={seriesFrom}
			/>
			{busyId && <output>本をダウンロードしています…</output>}
			{downloadError && (
				<p role="alert" className={styles.error}>
					{downloadError}
				</p>
			)}
		</main>
	)
}

export const Library = ({
	cancelPending,
	presentation = 'list',
	seriesName,
	seriesTarget,
	seriesFrom,
}: LibraryProps) => {
	const { setFile, setPendingBook } = useReaderApp()
	// A denial or unmount releases any pending reader, so none outlives the list.
	const { books, loading, listError, retry, setBooks } = useCatalogScreen({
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
				retry={retry}
				busyId={busyId}
				openBook={openBook}
				downloadError={downloadError}
				onBooksSaved={setBooks}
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
				retry={retry}
				busyId={busyId}
				openBook={openBook}
				downloadError={downloadError}
				savedSeries={savedSeries}
				toggleSeries={toggleSeries}
				savedIds={savedIds}
				toggleBookSave={toggleSave}
				onRenamed={(renamed) => {
					setBooks(renamed)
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
				books={books}
				retry={retry}
			/>
			{!loading && !listError && (
				<BookList books={books} busyId={busyId} openBook={openBook} />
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
