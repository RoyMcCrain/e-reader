import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
	BookCover,
	BookshelfBook,
	SeriesBook,
} from '#components/library/Bookshelf'
import { booksFromResponse } from '#components/library/Library'
import { useReaderApp } from '#components/providers/ReaderProvider'
import { downloadBookFile } from '#lib/library/book-file'
import {
	formatReadAt,
	pickRandomBooks,
	selectHistoryEntries,
	sortBooks,
} from '#lib/library/bookshelf'
import type { HistoryEntry } from '#lib/library/bookshelf'
import { loadOfflineFile, removeOfflineBook } from '#lib/library/offline-books'
import {
	fetchMergedReadLater,
	removeReadLater,
	removeReadLaterSeries,
} from '#lib/library/read-later'
import type { SavedBook, SavedSeries } from '#lib/library/read-later'
import { fetchRecency } from '#lib/library/recency'
import type { CloudBook } from '#lib/library/types'

import styles from '#routes/index.module.css'

type LoadError = 'auth' | 'offline' | 'unavailable' | ''

const loadErrorOf = (response: Response): LoadError => {
	if (response.status === 401 || response.status === 403) return 'auth'
	if (response.status === 503) return 'unavailable'
	return response.ok ? '' : 'offline'
}

const RecentCarousel = ({ entries }: { entries: HistoryEntry[] }) => {
	const track = useRef<HTMLUListElement>(null)
	const [scrollState, setScrollState] = useState<
		'none' | 'start' | 'middle' | 'end'
	>('none')
	useEffect(() => {
		const element = track.current
		const carousel = element?.parentElement
		if (!element || !carousel) return
		const update = () => {
			if (element.scrollWidth <= carousel.clientWidth)
				return setScrollState('none')
			if (element.scrollLeft <= 1) return setScrollState('start')
			if (element.scrollLeft >= element.scrollWidth - element.clientWidth - 1)
				return setScrollState('end')
			setScrollState('middle')
		}
		update()
		element.addEventListener('scroll', update)
		let frame = 0
		const observer = new ResizeObserver(() => {
			cancelAnimationFrame(frame)
			frame = requestAnimationFrame(update)
		})
		observer.observe(element)
		return () => {
			element.removeEventListener('scroll', update)
			observer.disconnect()
			cancelAnimationFrame(frame)
		}
	}, [entries])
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
				ref={track}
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
	const [recency, setRecency] = useState<Record<string, number>>()
	useEffect(() => {
		const controller = new AbortController()
		void fetchRecency(controller.signal).then((values) => {
			if (!controller.signal.aborted) setRecency(values)
		})
		return () => controller.abort()
	}, [])
	const entries = recency
		? selectHistoryEntries(books, recency).slice(0, 10)
		: []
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
const seriesRemoveFailed =
	'シリーズを後で読むから削除できませんでした。通信状況を確認して、もう一度お試しください。'

const SavedSeriesItems = ({
	series,
	busy,
	onRemove,
}: {
	series: SavedSeries[]
	busy: string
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
				disabled={busy !== ''}
				onClick={() => onRemove(entry.series)}
			>
				削除
			</button>
		</li>
	))

const OfflinePreview = ({ books }: { books: CloudBook[] }) => {
	const { setFile } = useReaderApp()
	const [saves, setSaves] = useState<SavedBook[]>([])
	const [savedSeries, setSavedSeries] = useState<SavedSeries[]>([])
	const [seriesBusy, setSeriesBusy] = useState('')
	const [busyId, setBusyId] = useState('')
	const [openError, setOpenError] = useState('')
	const alive = useRef(true)
	const pending = useRef<AbortController | null>(null)
	const reloadId = useRef(0)
	const reloadSaves = useCallback(() => {
		reloadId.current += 1
		const current = reloadId.current
		void fetchMergedReadLater(books).then(
			(list) => {
				if (!alive.current || reloadId.current !== current) return
				setSaves(list.books)
				setSavedSeries(list.series)
			},
			() => {},
		)
	}, [books])
	useEffect(() => {
		alive.current = true
		return () => {
			alive.current = false
			pending.current?.abort()
		}
	}, [])
	useEffect(() => {
		reloadSaves()
	}, [reloadSaves])
	// Server removal is best-effort: offline removes only this device, while an
	// online failure keeps the local copy and reports an error instead of
	// resurrecting the entry on the next reload.
	const removeSave = async (bookId: string) => {
		try {
			await removeReadLater(bookId)
		} catch (error) {
			if (!(error instanceof TypeError)) {
				setOpenError(
					'後で読むの削除に失敗しました。通信状況を確認して、もう一度お試しください。',
				)
				return
			}
		}
		await removeOfflineBook(bookId)
		reloadSaves()
	}
	const removeSeries = async (series: string) => {
		if (seriesBusy) return
		setSeriesBusy(series)
		setOpenError('')
		try {
			await removeReadLaterSeries(series)
		} catch {
			if (alive.current) setOpenError(seriesRemoveFailed)
		} finally {
			if (alive.current) setSeriesBusy('')
			reloadSaves()
		}
	}
	const openSaved = async (book: CloudBook, signal: AbortSignal) => {
		const saved = await loadOfflineFile(book.id).catch(() => undefined)
		if (!alive.current || signal.aborted) return
		if (saved) setFile(saved)
		else setOpenError(offlineOpenFailed)
	}
	const openBook = async (book: CloudBook) => {
		if (busyId) return
		pending.current?.abort()
		const controller = new AbortController()
		pending.current = controller
		setBusyId(book.id)
		setOpenError('')
		try {
			const file = await downloadBookFile(book, controller.signal)
			if (!alive.current || controller.signal.aborted) return
			setFile(file)
		} catch {
			if (!alive.current || controller.signal.aborted) return
			await openSaved(book, controller.signal)
		} finally {
			if (pending.current === controller) pending.current = null
			setBusyId((current) => (current === book.id ? '' : current))
		}
	}
	const savedCount = saves.length + savedSeries.length
	if (savedCount === 0) return null
	return (
		<section className={styles.preview} aria-labelledby="top-offline-heading">
			<div className={styles.previewHead}>
				<h2 id="top-offline-heading">後で読む</h2>
				<span>{savedCount}件</span>
			</div>
			<ul className={styles.previewGrid}>
				<SavedSeriesItems
					series={savedSeries}
					busy={seriesBusy}
					onRemove={(series) => void removeSeries(series)}
				/>
				{saves.map((save) => (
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
							onClick={() => void removeSave(save.bookId)}
						>
							削除
						</button>
					</li>
				))}
			</ul>
			{openError && <p role="alert">{openError}</p>}
		</section>
	)
}

function Home() {
	const navigate = useNavigate()
	const [books, setBooks] = useState<CloudBook[]>([])
	const [loading, setLoading] = useState(true)
	const [listError, setListError] = useState<LoadError>('')
	const [retryKey, setRetryKey] = useState(0)
	useEffect(() => {
		const controller = new AbortController()
		void (async () => {
			setLoading(true)
			setListError('')
			try {
				const response = await fetch('/api/books', {
					credentials: 'same-origin',
					signal: controller.signal,
				})
				const error = loadErrorOf(response)
				if (error) {
					await response.body?.cancel()
					if (!controller.signal.aborted) {
						setListError(error)
						setLoading(false)
					}
					return
				}
				const result: unknown = await response.json()
				if (!controller.signal.aborted) {
					setBooks(booksFromResponse(result))
					setLoading(false)
				}
			} catch {
				if (!controller.signal.aborted) {
					setListError('offline')
					setLoading(false)
				}
			}
		})()
		return () => controller.abort()
	}, [retryKey])
	const newBooks = sortBooks(
		books.filter((book) => book.uploadedAt),
		'newest',
	).slice(0, 10)
	const randomBooks = useMemo(() => pickRandomBooks(books, 5), [books])
	return (
		<main className={styles.home}>
			<div className={styles.brand}>
				<span>栞</span>
				<small>SHIORI · BROWSER READER</small>
			</div>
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
			<OfflinePreview books={books} />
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
					<button onClick={() => setRetryKey((key) => key + 1)}>再試行</button>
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
					{randomBooks.length > 0 && (
						<section
							className={styles.preview}
							aria-labelledby="top-random-heading"
						>
							<div className={styles.previewHead}>
								<h2 id="top-random-heading">ランダムピックアップ</h2>
								<span>最大5</span>
							</div>
							<ul className={styles.previewGrid}>
								{randomBooks.map((book) => (
									<li key={book.id}>
										<SeriesBook book={book} from="/" />
									</li>
								))}
							</ul>
						</section>
					)}
				</>
			)}
			<footer className={styles.foot}>
				<button
					className={styles.settingsLink}
					onClick={() =>
						void navigate({
							to: '/config',
							search: { from: undefined, name: undefined, origin: undefined },
						})
					}
				>
					設定
				</button>
				<br />
				本は読書時に取得します。
				<br />
				<span>
					操作：画面の左右端をタップ · ← → · Space / PageUp / PageDown
				</span>
			</footer>
		</main>
	)
}

export const Route = createFileRoute('/')({ component: Home })
