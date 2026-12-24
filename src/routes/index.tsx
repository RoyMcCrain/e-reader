import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useRef, useState } from 'react'

import {
	BookCover,
	BookshelfBook,
	SeriesBook,
	ShelfItem,
} from '#components/library/BookCard'
import { Carousel } from '#components/library/Carousel'
import {
	DeviceBooksProvider,
	deviceBookIdsOf,
} from '#components/library/device-books'
import {
	randomPickupLimit,
	useCatalogScreen,
	useRecency,
} from '#components/library/library-sources'
import { LibraryHeader } from '#components/library/LibraryHeader'
import { LibraryState } from '#components/library/LibraryState'
import { useOfflineSaves } from '#components/library/use-offline-saves'
import { useReadingStatuses } from '#components/library/use-reading-statuses'
import { useReaderApp } from '#components/providers/ReaderProvider'
import {
	formatReadAt,
	selectHistoryEntries,
	sortBooks,
} from '#lib/library/bookshelf'
import type { HistoryEntry } from '#lib/library/bookshelf'
import { openCloudBookFile } from '#lib/library/open-cloud-book'
import type { ReadingStatuses } from '#lib/library/reading-status'
import type { CloudBook } from '#lib/library/types'

import styles from '#routes/index.module.css'

const RecentCarousel = ({
	entries,
	statuses,
}: {
	entries: HistoryEntry[]
	statuses?: ReadingStatuses
}) => (
	<Carousel
		className={styles.recentCarousel}
		trackClassName={styles.recentTrack}
		listLabel="最近読んだ本のリスト"
		prevLabel="最近読んだ本を前へ"
		nextLabel="最近読んだ本を次へ"
		hideButtonsWhenUnscrollable
	>
		{entries.map((entry) =>
			entry.kind === 'series' ? (
				<li key={`series:${entry.series}`}>
					<Link
						className={styles.previewCard}
						to="/bookshelf/series"
						search={{ name: entry.series, from: '/' }}
					>
						<BookCover book={entry.representative} />
						<span className={styles.previewName}>{entry.series}</span>
						<span className={styles.previewMeta}>
							{entry.books.length} 冊 · {formatReadAt(entry.readAt)}
						</span>
					</Link>
				</li>
			) : (
				<li key={entry.book.id}>
					<SeriesBook book={entry.book} from="/" statuses={statuses} />
					<time
						className={styles.previewMeta}
						dateTime={new Date(entry.readAt).toISOString()}
					>
						{formatReadAt(entry.readAt)}
					</time>
				</li>
			),
		)}
	</Carousel>
)

const RecentBooksPreview = ({
	books,
	values,
	statuses,
}: {
	books: CloudBook[]
	values?: Record<string, number>
	statuses?: ReadingStatuses
}) => {
	const entries = values ? selectHistoryEntries(books, values).slice(0, 10) : []
	if (entries.length === 0) return null
	return (
		<section className={styles.preview} aria-labelledby="top-recent-heading">
			<div className={styles.previewHead}>
				<h2 id="top-recent-heading">最近読んだ本</h2>
				<span>最大10</span>
				<Link className={styles.previewMore} to="/history">
					すべて見る
				</Link>
			</div>
			<RecentCarousel entries={entries} statuses={statuses} />
		</section>
	)
}

type OfflineSaves = Pick<
	ReturnType<typeof useOfflineSaves>,
	'savedBooks' | 'savedSeries' | 'removeSave' | 'removeSeries'
>

const SavedSeriesItems = ({
	series,
	onRemove,
}: {
	series: OfflineSaves['savedSeries']
	onRemove: (series: string) => void
}) =>
	series.map((entry) => (
		<li key={`series:${entry.series}`}>
			<Link
				className={styles.previewCard}
				to="/bookshelf/series"
				search={{ name: entry.series, from: '/' }}
				aria-label={entry.series}
			>
				{entry.books[0] ? (
					<BookCover book={entry.books[0]} title={entry.series} />
				) : (
					<span className={styles.previewName}>{entry.series}</span>
				)}
			</Link>
			<button
				className={styles.removeButton}
				aria-label={`${entry.series}シリーズを後で読むから削除`}
				onClick={() => onRemove(entry.series)}
			>
				削除
			</button>
		</li>
	))

const OfflinePreview = ({
	savedBooks,
	savedSeries,
	removeSave,
	removeSeries,
	setSaveError,
	statuses,
}: OfflineSaves & {
	setSaveError: (message: string) => void
	statuses?: ReadingStatuses
}) => {
	const { setFile } = useReaderApp()
	const [busyId, setBusyId] = useState('')
	const pending = useRef<AbortController | null>(null)
	// Leaving this section must also cancel any pending book open.
	const attachSection = useCallback((element: HTMLElement | null) => {
		if (!element) return undefined
		return () => {
			pending.current?.abort()
			pending.current = null
		}
	}, [])
	const openBook = async (book: CloudBook) => {
		if (busyId) return
		pending.current?.abort()
		const controller = new AbortController()
		pending.current = controller
		setBusyId(book.id)
		setSaveError('')
		try {
			await openCloudBookFile({
				book,
				signal: controller.signal,
				setFile,
				setDownloadError: setSaveError,
			})
		} finally {
			if (pending.current === controller) pending.current = null
			setBusyId((current) => (current === book.id ? '' : current))
		}
	}
	const savedCount = savedBooks.length + savedSeries.length
	if (savedCount === 0) return null
	return (
		<section
			ref={attachSection}
			className={styles.preview}
			aria-labelledby="top-offline-heading"
		>
			<div className={styles.previewHead}>
				<h2 id="top-offline-heading">後で読む</h2>
				<span>{savedCount}件</span>
			</div>
			<ul className={styles.previewGrid}>
				<SavedSeriesItems series={savedSeries} onRemove={removeSeries} />
				{savedBooks.map((save) => (
					<li key={save.bookId}>
						<BookshelfBook
							book={{
								id: save.bookId,
								name: save.name,
								format: save.format,
								size: save.size,
							}}
							busyId={busyId}
							openBook={(book) => void openBook(book)}
							statuses={statuses}
						/>
						<button
							className={styles.removeButton}
							aria-label={`${save.name}を後で読むから削除`}
							onClick={() => removeSave(save.bookId)}
						>
							削除
						</button>
					</li>
				))}
			</ul>
		</section>
	)
}

const RandomPickup = ({
	books,
	savedIds,
	onToggleSave,
	onReroll,
	statuses,
}: {
	books: CloudBook[]
	savedIds: Set<string>
	onToggleSave: (book: CloudBook) => void
	onReroll: () => void
	statuses?: ReadingStatuses
}) => {
	if (books.length === 0) return null
	return (
		<section className={styles.preview} aria-labelledby="top-random-heading">
			<div className={styles.previewHead}>
				<h2 id="top-random-heading">ランダムピックアップ</h2>
				<span>最大{randomPickupLimit}</span>
				<button className={styles.rerollButton} onClick={onReroll}>
					再生成
				</button>
			</div>
			<ul className={styles.previewGrid}>
				{books.map((book) => (
					<ShelfItem
						key={book.id}
						book={book}
						savedIds={savedIds}
						onToggleSave={onToggleSave}
					>
						<SeriesBook book={book} from="/" statuses={statuses} />
					</ShelfItem>
				))}
			</ul>
		</section>
	)
}

const skeletonIndexes = Array.from({ length: 10 }, (_, index) => index)

const SkeletonCard = () => (
	<li>
		<span className={`${styles.skeleton} ${styles.skeletonCover}`} />
		<span className={`${styles.skeleton} ${styles.skeletonTitle}`} />
	</li>
)

const PreviewSkeleton = ({ carousel = false }: { carousel?: boolean }) => (
	<div className={styles.preview}>
		<div className={styles.previewHead}>
			<span className={`${styles.skeleton} ${styles.skeletonHeading}`} />
			<span className={`${styles.skeleton} ${styles.skeletonBadge}`} />
		</div>
		<ul className={carousel ? styles.skeletonTrack : styles.previewGrid}>
			{skeletonIndexes.map((index) => (
				<SkeletonCard key={index} />
			))}
		</ul>
	</div>
)

// The whole preview area is one atomic placeholder: real sections are rendered
// only after every source settles, so one section cannot push another down.
const HomeSkeleton = () => (
	<div className={styles.loadingArea}>
		<output className={styles.srOnly}>本を確認しています…</output>
		<div aria-hidden="true">
			<PreviewSkeleton carousel />
			<PreviewSkeleton />
			<PreviewSkeleton />
		</div>
	</div>
)

// Reading history saved on the device is enough to render; its refresh runs behind.
const recencyKnown = (recency: ReturnType<typeof useRecency>) =>
	!recency.loading || recency.values !== undefined

function Home() {
	const [saveError, setSaveError] = useState('')
	const catalog = useCatalogScreen({ withPickup: true })
	const { books, random: randomBooks, loading, listError, listNotice } = catalog
	const saves = useOfflineSaves(books, setSaveError)
	const recency = useRecency({ keepPrevious: true, reloadOnClose: false })
	const { statuses } = useReadingStatuses()
	const previewsReady = !loading && saves.ready && recencyKnown(recency)
	const savedIds = new Set(saves.savedBooks.map((save) => save.bookId))
	const deviceBookIds = deviceBookIdsOf(saves.savedBooks)
	const newBooks = sortBooks(
		books.filter((book) => book.uploadedAt),
		'newest',
	).slice(0, 10)
	return (
		<div className={styles.home}>
			<DeviceBooksProvider bookIds={deviceBookIds}>
				<LibraryHeader current="/" />
				<main className={styles.homeBody}>
					<section className={styles.intro}>
						<h1>
							ページをひらいて、
							<br />
							物語の中へ。
						</h1>
						<p>
							<Link
								className={styles.bookshelfLink}
								to="/bookshelf"
								search={{ from: undefined }}
							>
								本棚を開く
							</Link>
						</p>
					</section>
					{previewsReady ? (
						<>
							<OfflinePreview
								savedBooks={saves.savedBooks}
								savedSeries={saves.savedSeries}
								removeSave={saves.removeSave}
								removeSeries={saves.removeSeries}
								setSaveError={setSaveError}
								statuses={statuses}
							/>
							{saveError && <p role="alert">{saveError}</p>}
							<LibraryState
								loading={loading}
								listError={listError}
								listNotice={listNotice}
								retry={catalog.retry}
								books={books}
							/>
							{!listError && books.length > 0 && (
								<>
									<RecentBooksPreview
										books={books}
										values={recency.values}
										statuses={statuses}
									/>
									{newBooks.length > 0 && (
										<section
											className={styles.preview}
											aria-labelledby="top-new-heading"
										>
											<div className={styles.previewHead}>
												<h2 id="top-new-heading">新しい本</h2>
												<span>最大10</span>
												<Link
													className={styles.previewMore}
													to="/bookshelf"
													search={{ from: undefined }}
												>
													すべて見る
												</Link>
											</div>
											<ul className={styles.previewGrid}>
												{newBooks.map((book) => (
													<li key={book.id}>
														<SeriesBook
															book={book}
															from="/"
															statuses={statuses}
														/>
													</li>
												))}
											</ul>
										</section>
									)}
									<RandomPickup
										books={randomBooks}
										savedIds={savedIds}
										onToggleSave={saves.toggleSave}
										onReroll={catalog.reroll}
										statuses={statuses}
									/>
								</>
							)}
						</>
					) : (
						<HomeSkeleton />
					)}
				</main>
			</DeviceBooksProvider>
		</div>
	)
}

export const Route = createFileRoute('/')({ component: Home })
