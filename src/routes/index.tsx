import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useRef, useState } from 'react'

import {
	BookCover,
	BookshelfBook,
	SeriesBook,
	ShelfItem,
} from '#components/library/Bookshelf'
import { useCarouselTrack } from '#components/library/carousel-scroll'
import { useOfflineSaves } from '#components/library/Library'
import {
	randomPickupLimit,
	useCatalogScreen,
	useRecency,
} from '#components/library/library-sources'
import { LibraryHeader } from '#components/library/LibraryHeader'
import { useReaderApp } from '#components/providers/ReaderProvider'
import { downloadBookFile } from '#lib/library/book-file'
import {
	formatReadAt,
	selectHistoryEntries,
	sortBooks,
} from '#lib/library/bookshelf'
import type { HistoryEntry } from '#lib/library/bookshelf'
import { loadOfflineFile } from '#lib/library/offline-books'
import type { CloudBook } from '#lib/library/types'

import styles from '#routes/index.module.css'

const RecentCarousel = ({ entries }: { entries: HistoryEntry[] }) => {
	const { track, attach, scrollState } = useCarouselTrack()
	const scroll = (direction: number) =>
		track.current?.scrollBy({
			left: direction * track.current.clientWidth * 0.8,
		})
	return (
		<div className={styles.recentCarousel}>
			{scrollState !== 'none' && (
				<button
					aria-label="最近読んだ本を前へ"
					disabled={scrollState === 'start'}
					onClick={() => scroll(-1)}
				>
					‹
				</button>
			)}
			<ul
				ref={attach}
				className={styles.recentTrack}
				aria-label="最近読んだ本のリスト"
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
							<SeriesBook book={entry.book} from="/" />
							<time
								className={styles.previewMeta}
								dateTime={new Date(entry.readAt).toISOString()}
							>
								{formatReadAt(entry.readAt)}
							</time>
						</li>
					),
				)}
			</ul>
			{scrollState !== 'none' && (
				<button
					aria-label="最近読んだ本を次へ"
					disabled={scrollState === 'end'}
					onClick={() => scroll(1)}
				>
					›
				</button>
			)}
		</div>
	)
}

const RecentBooksPreview = ({ books }: { books: CloudBook[] }) => {
	// Loads once on mount; the preview stays hidden until read positions arrive.
	const { values } = useRecency({ keepPrevious: true, reloadOnClose: false })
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
			<RecentCarousel entries={entries} />
		</section>
	)
}

const offlineOpenFailed =
	'本をダウンロードできませんでした。通信状況を確認して、もう一度お試しください。'

type OfflineSaves = Pick<
	ReturnType<typeof useOfflineSaves>,
	| 'savedBooks'
	| 'savedSeries'
	| 'seriesBusy'
	| 'saveBusyId'
	| 'removeSave'
	| 'removeSeries'
>

const SavedSeriesItems = ({
	series,
	busy,
	onRemove,
}: {
	series: OfflineSaves['savedSeries']
	busy: boolean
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
				disabled={busy}
				onClick={() => onRemove(entry.series)}
			>
				削除
			</button>
		</li>
	))

const OfflinePreview = ({
	savedBooks,
	savedSeries,
	seriesBusy,
	saveBusyId,
	removeSave,
	removeSeries,
	setSaveError,
}: OfflineSaves & { setSaveError: (message: string) => void }) => {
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
	const openSaved = async (
		bookId: string,
		signal: AbortSignal,
	): Promise<void> => {
		const saved = await loadOfflineFile(bookId).catch(() => undefined)
		if (signal.aborted) return
		if (saved) setFile(saved)
		else setSaveError(offlineOpenFailed)
	}
	const openBook = async (book: CloudBook) => {
		if (busyId) return
		pending.current?.abort()
		const controller = new AbortController()
		pending.current = controller
		setBusyId(book.id)
		setSaveError('')
		try {
			const file = await downloadBookFile(book, controller.signal)
			if (controller.signal.aborted) return
			setFile(file)
		} catch {
			if (controller.signal.aborted) return
			await openSaved(book.id, controller.signal)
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
				<SavedSeriesItems
					series={savedSeries}
					busy={seriesBusy.size > 0}
					onRemove={removeSeries}
				/>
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
						/>
						<button
							className={styles.removeButton}
							aria-label={`${save.name}を後で読むから削除`}
							disabled={saveBusyId === save.bookId}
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
	saveBusyId,
	onToggleSave,
	onReroll,
}: {
	books: CloudBook[]
	savedIds: Set<string>
	saveBusyId: string
	onToggleSave: (book: CloudBook) => void
	onReroll: () => void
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
						saveBusyId={saveBusyId}
						onToggleSave={onToggleSave}
					>
						<SeriesBook book={book} from="/" />
					</ShelfItem>
				))}
			</ul>
		</section>
	)
}

function Home() {
	const [saveError, setSaveError] = useState('')
	const catalog = useCatalogScreen({ withPickup: true })
	const { books, random: randomBooks, loading, listError } = catalog
	const saves = useOfflineSaves(books, setSaveError)
	const savedIds = new Set(saves.savedBooks.map((save) => save.bookId))
	const newBooks = sortBooks(
		books.filter((book) => book.uploadedAt),
		'newest',
	).slice(0, 10)
	return (
		<div className={styles.home}>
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
				<OfflinePreview
					savedBooks={saves.savedBooks}
					savedSeries={saves.savedSeries}
					seriesBusy={saves.seriesBusy}
					saveBusyId={saves.saveBusyId}
					removeSave={saves.removeSave}
					removeSeries={saves.removeSeries}
					setSaveError={setSaveError}
				/>
				{saveError && <p role="alert">{saveError}</p>}
				{loading ? (
					<p>本を確認しています…</p>
				) : listError === 'auth' ? (
					<p>
						本を読むにはログインが必要です。{' '}
						<a href="https://reader.rrrr.dev/">ログイン</a>
					</p>
				) : listError ? (
					<div>
						<p>
							{listError === 'unavailable'
								? '本は現在利用できません。'
								: '本を確認できませんでした。'}
						</p>
						<button onClick={catalog.retry}>再試行</button>
					</div>
				) : books.length === 0 ? (
					<p>本はありません。</p>
				) : (
					<>
						<RecentBooksPreview books={books} />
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
											<SeriesBook book={book} from="/" />
										</li>
									))}
								</ul>
							</section>
						)}
						<RandomPickup
							books={randomBooks}
							savedIds={savedIds}
							saveBusyId={saves.saveBusyId}
							onToggleSave={saves.toggleSave}
							onReroll={catalog.reroll}
						/>
					</>
				)}
			</main>
		</div>
	)
}

export const Route = createFileRoute('/')({ component: Home })
