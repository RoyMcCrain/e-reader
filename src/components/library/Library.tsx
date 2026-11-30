import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'

import {
	Bookshelf,
	BookshelfBook,
	RelatedSeriesCarousel,
	SaveButton,
	SeriesSaveButton,
} from '#components/library/Bookshelf'
import { History } from '#components/library/History'
import { SeriesRename } from '#components/library/SeriesRename'
import { useReaderApp } from '#components/providers/ReaderProvider'
import type { PendingBook } from '#components/providers/ReaderProvider'
import { downloadBookFile } from '#lib/library/book-file'
import {
	displayTitle,
	latestReadBook,
	selectRelatedSeries,
	seriesAuthors,
	sortBooks,
} from '#lib/library/bookshelf'
import {
	parseReadLaterSeriesName,
	validBookMetadata,
} from '#lib/library/metadata'
import {
	loadOfflineFile,
	removeOfflineBook,
	saveOfflineBook,
} from '#lib/library/offline-books'
import {
	fetchMergedReadLater,
	removeReadLater,
	removeReadLaterSeries,
	saveReadLater,
	saveReadLaterSeries,
} from '#lib/library/read-later'
import type { SavedBook, SavedSeries } from '#lib/library/read-later'
import { fetchRecency } from '#lib/library/recency'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Library.module.css'

interface LibraryProps {
	cancelPending: RefObject<(() => void) | null>
	presentation?: 'list' | 'bookshelf' | 'series' | 'history'
	seriesName?: string
	seriesTarget?: string
	seriesFrom?: SeriesFrom
}

const formatSize = (size: number) =>
	size < 1024 * 1024
		? `${Math.max(1, Math.round(size / 1024))} KB`
		: `${(size / (1024 * 1024)).toFixed(1)} MB`
const validId = (id: unknown) =>
	typeof id === 'string' && /^[a-f\d]{64}$/i.test(id)
const validFormat = (format: unknown) => format === 'epub' || format === 'zip'
const validSize = (size: unknown) =>
	typeof size === 'number' && Number.isFinite(size) && size >= 0
const isRecord = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const validBook = (value: unknown): value is CloudBook => {
	if (!isRecord(value)) return false
	const book = value
	return (
		validId(book.id) &&
		typeof book.name === 'string' &&
		validFormat(book.format) &&
		validSize(book.size) &&
		validBookMetadata(book)
	)
}

export const booksFromResponse = (value: unknown): CloudBook[] => {
	if (!isRecord(value) || !Array.isArray(value.books))
		throw new Error('Invalid book list response')
	return value.books.filter(validBook)
}

const getBooksError = (
	response: Response,
): 'auth' | 'offline' | 'unavailable' | '' => {
	if (response.status === 401 || response.status === 403) return 'auth'
	if (response.status === 503) return 'unavailable'
	return response.ok ? '' : 'offline'
}

const applyBooksResponse = async (
	response: Response,
	setBooks: (books: CloudBook[]) => void,
	setListError: (error: 'auth' | 'offline' | 'unavailable' | '') => void,
	controller: AbortController,
) => {
	if (controller.signal.aborted) return
	const error = getBooksError(response)
	if (error) {
		await response.body?.cancel()
		if (!controller.signal.aborted) setListError(error)
		return
	}
	const result: unknown = await response.json()
	if (!controller.signal.aborted) setBooks(booksFromResponse(result))
}

const loadBooks = async (
	setBooks: (books: CloudBook[]) => void,
	setListError: (error: 'auth' | 'offline' | 'unavailable' | '') => void,
	setLoading: (loading: boolean) => void,
	controller: AbortController,
) => {
	setLoading(true)
	setListError('')
	try {
		const response = await fetch('/api/books', {
			credentials: 'same-origin',
			signal: controller.signal,
		})
		await applyBooksResponse(response, setBooks, setListError, controller)
	} catch {
		if (!controller.signal.aborted) setListError('offline')
	} finally {
		if (!controller.signal.aborted) setLoading(false)
	}
}

const downloadBook = async (
	book: CloudBook,
	controller: AbortController,
	setFile: (file: File) => void,
) => {
	const file = await downloadBookFile(book, controller.signal)
	if (!controller.signal.aborted) setFile(file)
}

interface LibraryStateProps {
	loading: boolean
	listError: 'auth' | 'offline' | 'unavailable' | ''
	books: CloudBook[]
	retry: () => void
}

const LibraryState = ({
	loading,
	listError,
	books,
	retry,
}: LibraryStateProps) => {
	if (loading) return <p>本を確認しています…</p>
	switch (listError) {
		case 'auth':
			return (
				<p>
					本を読むにはログインが必要です。{' '}
					<a href="https://reader.rrrr.dev/">ログイン</a>
				</p>
			)
		case 'offline':
			return <p>本を確認できませんでした。</p>
		case 'unavailable':
			return (
				<div>
					<p>本は現在利用できません。</p>
					<button onClick={retry}>再試行</button>
				</div>
			)
		case '':
			return books.length === 0 ? <p>本はありません。</p> : null
	}
}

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
						<span className={styles.name}>{displayTitle(book)}</span>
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

const downloadFailed =
	'本をダウンロードできませんでした。通信状況を確認して、もう一度お試しください。'
const offlineSaveFailed =
	'オフライン保存に失敗しました。通信状況を確認して、もう一度お試しください。'
const removeSaveFailed =
	'後で読むの削除に失敗しました。通信状況を確認して、もう一度お試しください。'

const openSavedOrFail = async (
	book: CloudBook,
	actions: DownloadActions,
	signal: AbortSignal,
) => {
	const saved = await loadOfflineFile(book.id).catch(() => undefined)
	if (signal.aborted) return
	if (saved) actions.setFile(saved)
	else actions.setDownloadError(downloadFailed)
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
		await downloadBook(book, controller, actions.setFile)
	} catch {
		if (!controller.signal.aborted)
			await openSavedOrFail(book, actions, controller.signal)
	} finally {
		if (cancelPending.current === cancel) cancelPending.current = null
		if (!controller.signal.aborted) {
			actions.setBusyId('')
			clearPendingBook(actions, cancel)
		}
	}
}

// Saves are the union of the server list and IndexedDB; this hook keeps the shelf in step.
export const useOfflineSaves = (
	books: CloudBook[],
	setDownloadError: (message: string) => void,
) => {
	const [savedBooks, setSavedBooks] = useState<SavedBook[]>([])
	const [savedSeries, setSavedSeries] = useState<SavedSeries[]>([])
	const [seriesBusy, setSeriesBusy] = useState<Set<string>>(new Set())
	const [saveBusyId, setSaveBusyId] = useState('')
	const inFlight = useRef(new Set<string>())
	const reloadId = useRef(0)
	const latestReload = useRef(Promise.resolve())
	const reloadSaves = useCallback(() => {
		reloadId.current += 1
		const current = reloadId.current
		const reload: Promise<void> = fetchMergedReadLater(books)
			.then((saves) => {
				// A newer reload owns state; wait so series locks follow the latest state.
				if (reloadId.current !== current) return latestReload.current
				setSavedBooks(saves.books)
				setSavedSeries(saves.series)
			})
			.catch(() => {})
		latestReload.current = reload
		return reload
	}, [books])
	useEffect(() => {
		void reloadSaves()
	}, [reloadSaves])
	const settle = async (bookId: string, action: () => Promise<void>) => {
		if (inFlight.current.has(bookId)) return
		inFlight.current.add(bookId)
		setSaveBusyId(bookId)
		setDownloadError('')
		try {
			await action()
		} catch {
			setDownloadError(offlineSaveFailed)
		} finally {
			// Keep the book locked until its saved/unsaved state is reloaded.
			await reloadSaves()
			inFlight.current.delete(bookId)
			setSaveBusyId((current) => (current === bookId ? '' : current))
		}
	}
	// Server sync is best-effort: offline removes only this device; online
	// failures keep the local copy and report an error instead of resurrecting.
	const removeSave = (bookId: string) =>
		void settle(bookId, async () => {
			try {
				await removeReadLater(bookId)
			} catch (error) {
				if (!(error instanceof TypeError)) {
					setDownloadError(removeSaveFailed)
					return
				}
			}
			await removeOfflineBook(bookId)
		})
	const saveBook = (book: CloudBook) =>
		void settle(book.id, async () => {
			await saveReadLater(book.id).catch(() => undefined)
			await saveOfflineBook(
				book,
				await downloadBookFile(book, new AbortController().signal),
			)
		})
	const settleSeries = async (
		series: string,
		action: () => Promise<void>,
		failure: string,
	) => {
		const key = `series:${series}`
		if (inFlight.current.has(key)) return
		inFlight.current.add(key)
		setSeriesBusy((current) => new Set(current).add(series))
		setDownloadError('')
		try {
			await action()
		} catch {
			setDownloadError(failure)
		} finally {
			// Keep the toggle locked until its saved/unsaved state is reloaded.
			await reloadSaves()
			inFlight.current.delete(key)
			setSeriesBusy((current) => {
				const next = new Set(current)
				next.delete(series)
				return next
			})
		}
	}
	const seriesSaveFailed =
		'シリーズを後で読むに保存できませんでした。通信状況を確認して、もう一度お試しください。'
	const seriesRemoveFailed =
		'シリーズを後で読むから削除できませんでした。通信状況を確認して、もう一度お試しください。'
	const toggleSeries = (name: string) => {
		const series = parseReadLaterSeriesName(name)
		if (series === undefined) return
		const saved = savedSeries.some((entry) => entry.series === series)
		void settleSeries(
			series,
			saved
				? () => removeReadLaterSeries(series)
				: () => saveReadLaterSeries(series),
			saved ? seriesRemoveFailed : seriesSaveFailed,
		)
	}
	const removeSeries = (name: string) => {
		const series = parseReadLaterSeriesName(name)
		if (series === undefined) return
		void settleSeries(
			series,
			() => removeReadLaterSeries(series),
			seriesRemoveFailed,
		)
	}
	const toggleSave = (book: CloudBook) => {
		if (savedBooks.some((save) => save.bookId === book.id)) removeSave(book.id)
		else saveBook(book)
	}
	return {
		savedBooks,
		savedSeries,
		seriesBusy,
		saveBusyId,
		toggleSave,
		removeSave,
		toggleSeries,
		removeSeries,
	}
}

interface SeriesDetailsProps {
	books: CloudBook[]
	seriesName?: string
	seriesFrom?: '/' | '/bookshelf' | '/history'
	loading: boolean
	listError: LibraryStateProps['listError']
	retry: () => void
	busyId: string
	openBook: (book: CloudBook) => void
	downloadError: string
	savedSeries: SavedSeries[]
	seriesBusy: Set<string>
	toggleSeries: (series: string) => void
	savedIds: Set<string>
	saveBusyId: string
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
	saveBusyId,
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
							busy={saveBusyId === book.id}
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

const loadRecency = (
	requestId: { current: number },
	setRecency: (values: Record<string, number>) => void,
) => {
	requestId.current += 1
	const current = requestId.current
	// Keep the previous mark while refetching or after a failed refetch.
	void fetchRecency().then((values) => {
		if (values && current === requestId.current) setRecency(values)
	})
}

// Loads read positions on mount and again after the reader closes.
const useLatestRead = (books: CloudBook[], ready: boolean) => {
	const { file } = useReaderApp()
	const [recency, setRecency] = useState<Record<string, number>>()
	const requestId = useRef(0)
	const wasOpen = useRef(false)
	useEffect(() => {
		loadRecency(requestId, setRecency)
		return () => {
			requestId.current += 1
		}
	}, [])
	useEffect(() => {
		if (file !== undefined) {
			wasOpen.current = true
			return
		}
		if (!wasOpen.current) return
		wasOpen.current = false
		loadRecency(requestId, setRecency)
	}, [file])
	return ready && recency ? latestReadBook(books, recency) : undefined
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
			aria-label={`続きを読む、${displayTitle(latest.book)}`}
			disabled={Boolean(busyId)}
			onClick={() => openBook(latest.book)}
		>
			続きを読む
			<span>{displayTitle(latest.book).replace(/\.(epub|zip)$/i, '')}</span>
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
	seriesBusy,
	toggleSeries,
	seriesFrom,
	hasVolumes,
	onRenamed,
}: Pick<
	SeriesDetailsProps,
	| 'seriesName'
	| 'savedSeries'
	| 'seriesBusy'
	| 'toggleSeries'
	| 'seriesFrom'
	| 'onRenamed'
> & { title: string; hasVolumes: boolean }) => {
	const series = parseReadLaterSeriesName(seriesName)
	return (
		<div className={styles.seriesHeading}>
			<h1>{title}</h1>
			{seriesName !== undefined && hasVolumes && (
				<SeriesRename
					series={seriesName}
					from={seriesFrom}
					onRenamed={onRenamed}
				/>
			)}
			{series !== undefined && (
				<SeriesSaveButton
					series={series}
					className={styles.seriesSaveButton}
					saved={savedSeries.some((entry) => entry.series === series)}
					busy={seriesBusy.has(series)}
					onToggle={toggleSeries}
				/>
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
			<SeriesBackLink from={seriesFrom} name={seriesName} />
			<SeriesHeading
				title={title}
				seriesName={seriesName}
				savedSeries={props.savedSeries}
				seriesBusy={props.seriesBusy}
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
	const [books, setBooks] = useState<CloudBook[]>([])
	const [loading, setLoading] = useState(true)
	const [listError, setListError] = useState<
		'auth' | 'offline' | 'unavailable' | ''
	>('')
	const [busyId, setBusyId] = useState('')
	const [downloadError, setDownloadError] = useState('')
	const listController = useRef<AbortController | null>(null)
	const {
		savedBooks,
		savedSeries,
		seriesBusy,
		saveBusyId,
		toggleSave,
		removeSave,
		toggleSeries,
		removeSeries,
	} = useOfflineSaves(books, setDownloadError)
	const savedIds = new Set(savedBooks.map((save) => save.bookId))

	useEffect(() => {
		const controller = new AbortController()
		listController.current = controller
		void loadBooks(setBooks, setListError, setLoading, controller)
		return () => {
			listController.current?.abort()
			cancelPending.current?.()
			cancelPending.current = null
		}
	}, [cancelPending])

	const actions: DownloadActions = {
		setBusyId,
		setDownloadError,
		setFile,
		setPendingBook: pendingReaderFor(presentation, setPendingBook),
	}
	const openBook = (book: CloudBook) => {
		if (!cancelPending.current) void openCloudBook(book, actions, cancelPending)
	}

	const retry = () => {
		listController.current?.abort()
		const controller = new AbortController()
		listController.current = controller
		void loadBooks(setBooks, setListError, setLoading, controller)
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
				seriesBusy={seriesBusy}
				onToggleSeries={toggleSeries}
				onRemoveSeries={removeSeries}
				saveBusyId={saveBusyId}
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
				seriesBusy={seriesBusy}
				toggleSeries={toggleSeries}
				savedIds={savedIds}
				saveBusyId={saveBusyId}
				toggleBookSave={toggleSave}
				onRenamed={setBooks}
			/>
		)
	return (
		<section className={styles.library} aria-labelledby="library-heading">
			<h2 id="library-heading">本</h2>
			<LibraryState
				loading={loading}
				listError={listError}
				books={books}
				retry={() => {
					listController.current?.abort()
					const controller = new AbortController()
					listController.current = controller
					void loadBooks(setBooks, setListError, setLoading, controller)
				}}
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
