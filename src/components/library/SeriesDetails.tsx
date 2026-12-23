import { Link } from '@tanstack/react-router'

import {
	BookshelfBook,
	SaveButton,
	SeriesSaveButton,
} from '#components/library/BookCard'
import type { LibraryScreenProps } from '#components/library/library-screen'
import { useRecency } from '#components/library/library-sources'
import type { SeriesFrom } from '#components/library/library-types'
import { LibraryState } from '#components/library/LibraryState'
import { RelatedSeriesCarousel } from '#components/library/RelatedSeriesCarousel'
import { SeriesRename } from '#components/library/SeriesRename'
import { useReadingStatuses } from '#components/library/use-reading-statuses'
import {
	latestReadBook,
	selectRelatedSeries,
	seriesAuthors,
	sortBooks,
} from '#lib/library/bookshelf'
import { fileBaseName } from '#lib/library/file-name'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import type { SavedSeries } from '#lib/library/read-later'
import { parseBookStatus, statusOf } from '#lib/library/reading-status'
import type { BookStatus, ReadingStatuses } from '#lib/library/reading-status'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Library.module.css'

interface SeriesDetailsProps extends LibraryScreenProps {
	seriesName?: string
	seriesFrom?: SeriesFrom
	savedSeries: SavedSeries[]
	toggleSeries: (series: string) => void
	savedIds: Set<string>
	toggleBookSave: (book: CloudBook) => void
	onRenamed: () => void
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
	statuses,
	setStatus,
	savingIds,
	error,
}: SeriesDetailsProps & {
	latest?: ReturnType<typeof latestReadBook>
	statuses?: ReadingStatuses
	setStatus: (bookId: string, status: BookStatus) => Promise<void>
	savingIds: ReadonlySet<string>
	error: string
}) => {
	const title = seriesName ?? 'シリーズ未設定'
	if (loading || listError) return null
	if (!books.length) return <p>このシリーズの本は見つかりません。</p>
	return (
		<>
			<ul className={styles.books} aria-label={`${title}の収録本`}>
				{sortBooks(books, 'title').map((book) => (
					<li
						key={book.id}
						className={book.id === latest?.book.id ? styles.latest : undefined}
						aria-current={book.id === latest?.book.id ? 'true' : undefined}
					>
						<div className={styles.seriesBook}>
							<BookshelfBook
								book={book}
								busyId={busyId}
								openBook={openBook}
								statuses={statuses}
							/>
							<SaveButton
								book={book}
								saved={savedIds.has(book.id)}
								onToggle={toggleBookSave}
							/>
						</div>
						<select
							className={styles.statusSelect}
							aria-label={`${book.name}の読書状態`}
							value={statusOf(statuses, book.id)}
							disabled={statuses === undefined || savingIds.has(book.id)}
							onChange={(event) => {
								const next = parseBookStatus(event.currentTarget.value)
								if (next) void setStatus(book.id, next)
							}}
						>
							<option value="unread">未読</option>
							<option value="reading">途中</option>
							<option value="finished">完了</option>
						</select>
					</li>
				))}
			</ul>
			{error && (
				<p role="alert" className={styles.error}>
					{error}
				</p>
			)}
		</>
	)
}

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

export const SeriesDetails = (props: SeriesDetailsProps) => {
	const {
		books,
		seriesName,
		loading,
		listError,
		listNotice,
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
	const { statuses, setStatus, savingIds, error } = useReadingStatuses()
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
				listNotice={listNotice}
				books={books}
				retry={retry}
			/>
			<SeriesBookList
				{...props}
				books={selected}
				latest={latest}
				statuses={statuses}
				setStatus={setStatus}
				savingIds={savingIds}
				error={error}
			/>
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
