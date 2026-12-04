import { Link } from '@tanstack/react-router'
import {
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'
import type { PointerEvent, ReactNode } from 'react'

import { LibraryEditor } from '#components/library/LibraryEditor'
import { useReaderApp } from '#components/providers/ReaderProvider'
import { Icon } from '#components/reader/Icon'
import {
	filterBooks,
	formatUploadDay,
	groupBooks,
	groupBooksByUploadDate,
	sortBooks,
} from '#lib/library/bookshelf'
import type { BookSort, RelatedSeriesEntry } from '#lib/library/bookshelf'
import { coverTilt } from '#lib/library/cover-tilt'
import { holdDeviceTilt } from '#lib/library/device-tilt'
import { fileBaseName } from '#lib/library/file-name'
import { genreFilterOptions, parseGenreFilter } from '#lib/library/genres'
import type { GenreFilter } from '#lib/library/genres'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import type { SavedBook, SavedSeries } from '#lib/library/read-later'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Bookshelf.module.css'

export interface BookshelfProps {
	books: CloudBook[]
	loading: boolean
	listError: 'auth' | 'offline' | 'unavailable' | ''
	retry: () => void
	busyId: string
	openBook: (book: CloudBook) => void
	downloadError: string
	seriesTarget?: string
	onBooksSaved?: (books: CloudBook[]) => void
}

export interface BookshelfSaveProps {
	savedIds: Set<string>
	saveBusyId: string
	onToggleSave: (book: CloudBook) => void
	savedBooks: SavedBook[]
	savedSeries: SavedSeries[]
	seriesBusy: Set<string>
	onToggleSeries: (series: string) => void
	onRemoveSeries: (series: string) => void
	onRemoveSave: (id: string) => void
	onOpenSave: (save: SavedBook) => void
}

export const coverPalette = [
	'linear-gradient(145deg,var(--cover-1a),var(--cover-1b))',
	'linear-gradient(145deg,var(--cover-2a),var(--cover-2b))',
	'linear-gradient(145deg,var(--cover-3a),var(--cover-3b))',
	'linear-gradient(145deg,var(--cover-4a),var(--cover-4b))',
	'linear-gradient(145deg,var(--cover-5a),var(--cover-5b))',
]

type ParallaxCover = HTMLElement & { complete: boolean; naturalWidth: number }

const isParallaxDefined = () => Boolean(customElements.get('img-auto-parallax'))

const subscribeParallax = (notify: () => void) => {
	let active = true
	void customElements.whenDefined('img-auto-parallax').then(() => {
		if (active) notify()
	})
	return () => {
		active = false
	}
}

const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

const subscribeReducedMotion = (notify: () => void) => {
	const query = window.matchMedia(reducedMotionQuery)
	query.addEventListener('change', notify)
	return () => query.removeEventListener('change', notify)
}

const prefersReducedMotion = () => window.matchMedia(reducedMotionQuery).matches

interface BookActions {
	busyId: string
	openBook: (book: CloudBook) => void
}

export const BookCover = ({
	book,
	title = book.name,
}: {
	book: CloudBook
	title?: string
}) => {
	const [coverLoaded, setCoverLoaded] = useState(false)
	// Phones lean every card with the device tilt while covers are on screen.
	useEffect(() => holdDeviceTilt(), [])
	const parallaxReady = useSyncExternalStore(
		subscribeParallax,
		isParallaxDefined,
		() => false,
	)
	const reducedMotion = useSyncExternalStore(
		subscribeReducedMotion,
		prefersReducedMotion,
		() => false,
	)
	const src = `/api/books/${encodeURIComponent(book.id)}/cover`
	// React does not wire onLoad for custom elements; a callback ref subscribes
	// at commit and catches covers that finished loading from cache before it.
	const parallaxRef = (element: ParallaxCover | null) => {
		if (!element) return
		const onLoad = () => setCoverLoaded(true)
		element.addEventListener('load', onLoad)
		if (element.complete && element.naturalWidth > 0) onLoad()
		return () => element.removeEventListener('load', onLoad)
	}
	// Lean the card toward a hovering pointer; touch keeps the gyro/scroll parallax only.
	const tiltCard = (event: PointerEvent<HTMLSpanElement>) => {
		if (reducedMotion || event.pointerType !== 'mouse') return
		const card = event.currentTarget
		const tilt = coverTilt(
			card.getBoundingClientRect(),
			event.clientX,
			event.clientY,
		)
		card.style.setProperty('--tilt-x', `${tilt.rotateX}deg`)
		card.style.setProperty('--tilt-y', `${tilt.rotateY}deg`)
		card.style.setProperty('--glare-x', `${tilt.glareX}%`)
		card.style.setProperty('--glare-y', `${tilt.glareY}%`)
		card.dataset.tilting = 'true'
	}
	const resetCard = (event: PointerEvent<HTMLSpanElement>) => {
		delete event.currentTarget.dataset.tilting
	}
	return (
		<>
			<span
				className={styles.coverTilt}
				onPointerMove={tiltCard}
				onPointerLeave={resetCard}
			>
				<span
					className={styles.cover}
					style={{
						background:
							coverPalette[book.id.charCodeAt(0) % coverPalette.length],
					}}
				>
					{parallaxReady ? (
						<img-auto-parallax
							ref={parallaxRef}
							className={styles.coverParallax}
							src={src}
							alt=""
							loading="lazy"
							decoding="async"
							// Plain image without GPU work when motion is unwanted.
							disabled={reducedMotion}
							// Visible depth on small thumbnails: a stronger shift, an idle
							// drift, every cover leaning toward the pointer anywhere on the
							// page, and a gentle depth-of-field that follows it.
							strength={0.08}
							// Phones steer by tilt/scroll, which barely moves a small thumbnail.
							multiplier='{"gyro":2,"scroll":2}'
							idle="sway"
							trigger-hover-target="document"
							focus-blur={0.35}
							focus-blur-on="hover"
							// Custom elements render `true` as an empty attribute; keep the CSS value.
							data-loaded={String(coverLoaded)}
						/>
					) : (
						// Until (or unless) the parallax element registers, keep the plain cover.
						<img
							className={styles.coverImage}
							src={src}
							alt=""
							loading="lazy"
							decoding="async"
							data-loaded={coverLoaded}
							onLoad={() => setCoverLoaded(true)}
						/>
					)}
					<span className={styles.spine} />
					<span className={styles.coverTitle}>{fileBaseName(book.name)}</span>
					<span className={styles.badge}>{book.format.toUpperCase()}</span>
					<span className={styles.glare} aria-hidden="true" />
				</span>
			</span>
			<span className={styles.cardTitle}>{title}</span>
		</>
	)
}

export const BookshelfBook = ({
	book,
	busyId,
	openBook,
}: BookActions & { book: CloudBook }) => (
	<button
		className={styles.book}
		aria-label={`${book.name}、${book.format.toUpperCase()}`}
		disabled={Boolean(busyId)}
		onClick={() => openBook(book)}
	>
		<BookCover book={book} />
	</button>
)

interface SaveProps {
	savedIds?: Set<string>
	saveBusyId?: string
	onToggleSave?: (book: CloudBook) => void
	savedSeries?: SavedSeries[]
	seriesBusy?: Set<string>
	onToggleSeries?: (series: string) => void
}

const saveName = (book: CloudBook, saved: boolean) =>
	saved
		? `${book.name}の保存済みを取り消す`
		: `${book.name}を後で読むために保存`

export const SaveButton = ({
	book,
	saved,
	busy,
	onToggle,
}: {
	book: CloudBook
	saved: boolean
	busy: boolean
	onToggle: (book: CloudBook) => void
}) => (
	<button
		type="button"
		data-save-button
		className={
			saved
				? `${styles.saveButton} ${styles.saveButtonSaved}`
				: styles.saveButton
		}
		aria-label={saveName(book, saved)}
		disabled={busy}
		onClick={() => onToggle(book)}
	>
		<Icon name="bookmark" />
	</button>
)

export const SeriesSaveButton = ({
	series,
	saved,
	busy,
	onToggle,
	className,
}: {
	series: string
	saved: boolean
	busy: boolean
	onToggle: (series: string) => void
	className?: string
}) => (
	<button
		type="button"
		data-save-button
		className={`${saved ? `${styles.saveButton} ${styles.saveButtonSaved}` : styles.saveButton} ${className ?? ''}`}
		aria-label={
			saved
				? `${series}シリーズの保存済みを取り消す`
				: `${series}シリーズを後で読むために保存`
		}
		disabled={busy}
		onClick={() => onToggle(series)}
	>
		<Icon name="bookmark" />
	</button>
)

// The save button is a sibling of the card link/button, never nested inside it.
export const ShelfItem = ({
	book,
	savedIds,
	saveBusyId,
	onToggleSave,
	children,
}: SaveProps & { book: CloudBook; children: ReactNode }) => (
	<li className={onToggleSave ? styles.cardCell : undefined}>
		{children}
		{onToggleSave && (
			<SaveButton
				book={book}
				saved={savedIds?.has(book.id) ?? false}
				busy={saveBusyId === book.id}
				onToggle={onToggleSave}
			/>
		)}
	</li>
)

export const SeriesBook = ({
	book,
	from = '/bookshelf',
}: {
	book: CloudBook
	from?: '/' | '/bookshelf'
}) => (
	<Link
		className={styles.book}
		to="/bookshelf/series"
		search={{ name: book.series, from }}
		aria-label={`${book.name}、${book.format.toUpperCase()}`}
	>
		<BookCover book={book} />
	</Link>
)

interface FilterControlsProps {
	query: string
	setQuery: (value: string) => void
	genre: GenreFilter
	setGenre: (value: GenreFilter) => void
	sort: BookSort
	setSort: (value: BookSort) => void
}

const FilterControls = ({
	query,
	setQuery,
	genre,
	setGenre,
	sort,
	setSort,
}: FilterControlsProps) => {
	const clear = () => {
		setQuery('')
		setGenre('all')
	}
	return (
		<div className={styles.filters}>
			<label className={styles.searchField}>
				タイトル・シリーズ・著者で検索
				<input
					type="search"
					value={query}
					onChange={(event) => setQuery(event.currentTarget.value)}
				/>
			</label>
			<label>
				表示順
				<select
					aria-label="表示順"
					value={sort}
					onChange={(event) => setSort(event.currentTarget.value as BookSort)}
				>
					<option value="series">シリーズ別</option>
					<option value="newest">新しい順</option>
					<option value="title">タイトル順</option>
				</select>
			</label>
			<label>
				ジャンル
				<select
					aria-label="ジャンル"
					value={genre}
					onChange={(event) =>
						setGenre(parseGenreFilter(event.currentTarget.value) ?? 'all')
					}
				>
					{genreFilterOptions.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</select>
			</label>
			{(query || genre !== 'all') && (
				<button className={styles.clearButton} onClick={clear}>
					条件をクリア
				</button>
			)}
		</div>
	)
}

export const LocalFileButton = () => {
	const { setFile } = useReaderApp()
	const input = useRef<HTMLInputElement>(null)
	const [message, setMessage] = useState('')
	return (
		<>
			<button type="button" onClick={() => input.current?.click()}>
				ファイルを開く
			</button>
			<input
				ref={input}
				type="file"
				accept=".epub,.zip,application/epub+zip,application/zip"
				hidden
				onChange={(event) => {
					const selected = event.currentTarget.files?.[0]
					event.currentTarget.value = ''
					if (!selected) return
					if (!/\.(epub|zip)$/i.test(selected.name)) {
						setMessage('EPUBまたは画像ZIPを選んでください。')
						return
					}
					setMessage('')
					setFile(selected)
				}}
			/>
			{message && <span role="alert">{message}</span>}
		</>
	)
}

const RecentBooks = ({
	books,
	busyId,
	openBook,
	...save
}: BookActions & SaveProps & { books: CloudBook[] }) => {
	const recent = sortBooks(
		books.filter((book) => book.uploadedAt),
		'newest',
	).slice(0, 8)
	return (
		<section className={styles.section} aria-labelledby="recent-heading">
			<div className={styles.sectionHead}>
				<h2 id="recent-heading">最近アップロードされた本</h2>
				<span>最大8冊</span>
			</div>
			{recent.length ? (
				<Carousel
					listLabel="最近アップロードされた本の一覧"
					prevLabel="最近アップロードされた本を前へ"
					nextLabel="最近アップロードされた本を次へ"
					itemCount={recent.length}
				>
					{recent.map((book) => (
						<ShelfItem key={book.id} book={book} {...save}>
							<BookshelfBook book={book} busyId={busyId} openBook={openBook} />
						</ShelfItem>
					))}
				</Carousel>
			) : (
				<p>
					{books.length
						? 'アップロード日時が未登録の本は最近の本に表示されません。'
						: '最近アップロードされた本はありません。'}
				</p>
			)}
		</section>
	)
}

interface AllBooksProps extends SaveProps, BookActions {
	books: CloudBook[]
	filtered: CloudBook[]
	sort: BookSort
}

interface CarouselProps {
	listLabel: string
	prevLabel: string
	nextLabel: string
	itemCount: number
	children: ReactNode
}

const Carousel = ({
	listLabel,
	prevLabel,
	nextLabel,
	itemCount,
	children,
}: CarouselProps) => {
	const track = useRef<HTMLUListElement>(null)
	const [scrollState, setScrollState] = useState('none')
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
	}, [itemCount])
	const scroll = (direction: number) =>
		track.current?.scrollBy({
			left: direction * track.current.clientWidth * 0.8,
		})
	return (
		<div className={styles.carousel}>
			<button
				aria-label={prevLabel}
				disabled={scrollState === 'start' || scrollState === 'none'}
				onClick={() => scroll(-1)}
			>
				‹
			</button>
			<ul ref={track} aria-label={listLabel}>
				{children}
			</ul>
			<button
				aria-label={nextLabel}
				disabled={scrollState === 'end' || scrollState === 'none'}
				onClick={() => scroll(1)}
			>
				›
			</button>
		</div>
	)
}

export const RelatedSeriesCarousel = ({
	entries,
	from,
}: {
	entries: RelatedSeriesEntry[]
	from?: '/' | '/bookshelf' | '/history'
}) => (
	<Carousel
		listLabel="同じ著者の別シリーズの一覧"
		prevLabel="同じ著者の別シリーズを前へ"
		nextLabel="同じ著者の別シリーズを次へ"
		itemCount={entries.length}
	>
		{entries.map(({ series, book }) => (
			<li key={series}>
				<Link
					className={styles.book}
					to="/bookshelf/series"
					search={{ name: series, from }}
					aria-label={series}
				>
					<BookCover book={book} title={series} />
				</Link>
			</li>
		))}
	</Carousel>
)

const SeriesCarousel = ({
	name,
	books,
	busyId,
	openBook,
	...save
}: SaveProps &
	BookActions & {
		name: string
		books: CloudBook[]
	}) => (
	<Carousel
		listLabel={`${name}の本`}
		prevLabel={`${name}を前へ`}
		nextLabel={`${name}を次へ`}
		itemCount={books.length}
	>
		{books.map((book) => (
			<ShelfItem key={book.id} book={book} {...save}>
				<BookshelfBook book={book} busyId={busyId} openBook={openBook} />
			</ShelfItem>
		))}
	</Carousel>
)

const AllBooksContent = ({
	books,
	filtered,
	sort,
	busyId,
	openBook,
	...save
}: AllBooksProps) => {
	if (books.length === 0) return <p>本はありません。</p>
	if (filtered.length === 0) return <p>条件に合う本はありません。</p>

	if (sort === 'newest') {
		return groupBooksByUploadDate(filtered).map((group) => {
			const label =
				group.date === undefined
					? 'アップロード日未登録'
					: formatUploadDay(group.date)
			return (
				<section
					className={styles.group}
					data-upload-date={group.date ?? ''}
					key={group.date ?? 'unassigned'}
				>
					<h3>
						{label} <small>{group.books.length} 冊</small>
					</h3>
					<ul className={styles.grid} aria-label={`${label}の本`}>
						{group.books.map((book) => (
							<ShelfItem key={book.id} book={book} {...save}>
								<BookshelfBook
									book={book}
									busyId={busyId}
									openBook={openBook}
								/>
							</ShelfItem>
						))}
					</ul>
				</section>
			)
		})
	}

	if (sort !== 'series') {
		const sorted = sortBooks(filtered, sort)
		return (
			<ul className={styles.grid} aria-label="すべての本の一覧">
				{sorted.map((book) => (
					<ShelfItem key={book.id} book={book} {...save}>
						<BookshelfBook book={book} busyId={busyId} openBook={openBook} />
					</ShelfItem>
				))}
			</ul>
		)
	}

	return groupBooks(filtered).map((group) => {
		const saveSeries = parseReadLaterSeriesName(group.series)
		return (
			<section
				className={styles.group}
				data-series-shelf={group.series ?? ''}
				key={
					group.series === undefined ? 'unassigned' : `series:${group.series}`
				}
			>
				<div className={styles.groupHeading}>
					<h3 className={styles.groupTitle}>
						<Link
							to="/bookshelf/series"
							search={{ name: group.series, from: '/bookshelf' }}
						>
							{group.series ?? 'シリーズ未設定'}
						</Link>{' '}
						<small>{group.books.length} 冊</small>
					</h3>
					{saveSeries !== undefined && save.onToggleSeries && (
						<SeriesSaveButton
							series={saveSeries}
							saved={
								save.savedSeries?.some(
									(entry) => entry.series === saveSeries,
								) ?? false
							}
							busy={save.seriesBusy?.has(saveSeries) ?? false}
							onToggle={save.onToggleSeries}
						/>
					)}
				</div>
				<SeriesCarousel
					name={group.series ?? 'シリーズ未設定'}
					books={group.books}
					busyId={busyId}
					openBook={openBook}
					{...save}
				/>
			</section>
		)
	})
}

const AllBooks = (props: AllBooksProps) => (
	<section className={styles.section} aria-labelledby="all-heading">
		<h2 id="all-heading">すべての本</h2>
		<AllBooksContent {...props} />
	</section>
)

interface BookshelfContentProps
	extends BookshelfProps, BookshelfSaveProps, FilterControlsProps {
	filtered: CloudBook[]
}

export const LibraryStateMessage = ({
	loading,
	listError,
	retry,
}: Pick<BookshelfProps, 'loading' | 'listError' | 'retry'>) => {
	if (loading) return <p>本を確認しています…</p>
	if (!listError) return null
	if (listError === 'auth')
		return (
			<p>
				本を読むにはログインが必要です。{' '}
				<a href="https://reader.rrrr.dev/">ログイン</a>
			</p>
		)
	return (
		<div>
			<p>
				{listError === 'unavailable'
					? '本は現在利用できません。'
					: '本を確認できませんでした。'}
			</p>
			<button onClick={retry}>再試行</button>
		</div>
	)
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

const OfflineShelf = ({
	savedBooks,
	savedSeries,
	busyId,
	seriesBusy,
	onOpenSave,
	onRemoveSave,
	onRemoveSeries,
	query,
	genre,
}: Pick<
	BookshelfContentProps,
	| 'savedBooks'
	| 'savedSeries'
	| 'busyId'
	| 'seriesBusy'
	| 'onOpenSave'
	| 'onRemoveSave'
	| 'onRemoveSeries'
> &
	Pick<BookshelfContentProps, 'query' | 'genre'>) => {
	const filters = { query, format: 'all', genre } as const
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
							disabled={seriesBusy.size > 0}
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

const BookshelfResults = (props: BookshelfContentProps) => {
	const {
		books,
		loading,
		listError,
		retry,
		busyId,
		openBook,
		downloadError,
		filtered,
		sort,
		savedBooks,
		savedSeries,
		seriesBusy,
		onOpenSave,
		onRemoveSave,
		onRemoveSeries,
		query,
		genre,
	} = props
	const save = {
		savedIds: props.savedIds,
		saveBusyId: props.saveBusyId,
		onToggleSave: props.onToggleSave,
		savedSeries: props.savedSeries,
		seriesBusy: props.seriesBusy,
		onToggleSeries: props.onToggleSeries,
	}
	return (
		<>
			<LibraryStateMessage
				loading={loading}
				listError={listError}
				retry={retry}
			/>
			{!loading && (savedBooks.length > 0 || savedSeries.length > 0) && (
				<OfflineShelf
					savedBooks={savedBooks}
					savedSeries={savedSeries}
					seriesBusy={seriesBusy}
					busyId={busyId}
					onOpenSave={onOpenSave}
					onRemoveSave={onRemoveSave}
					onRemoveSeries={onRemoveSeries}
					query={query}
					genre={genre}
				/>
			)}
			{!loading && !listError && (
				<>
					<div className={styles.shelves}>
						<AllBooks
							books={books}
							filtered={filtered}
							sort={sort}
							busyId={busyId}
							openBook={openBook}
							{...save}
						/>
						<RecentBooks
							books={filtered}
							busyId={busyId}
							openBook={openBook}
							{...save}
						/>
					</div>
				</>
			)}
			{busyId && <output>本をダウンロードしています…</output>}
			{downloadError && <p role="alert">{downloadError}</p>}
		</>
	)
}

const BookshelfHeader = ({
	books,
	onBooksSaved,
}: {
	books: CloudBook[]
	onBooksSaved?: (books: CloudBook[]) => void
}) => (
	<header className={styles.header}>
		<a className={styles.brand} href="/">
			<strong className={styles.mark}>栞</strong>
			<span>BOOKSHELF</span>
		</a>
		<nav aria-label="メインナビゲーション">
			<Link to="/history">履歴</Link>
			<LocalFileButton />
			{onBooksSaved && <LibraryEditor books={books} onSaved={onBooksSaved} />}
			<Link
				to="/config"
				search={{ from: '/bookshelf', name: undefined, origin: undefined }}
			>
				設定
			</Link>
		</nav>
	</header>
)

// Exact match on the group key; the name is never interpolated into a selector.
// Moves only the shelf's own overflow container, so the page above it stays put.
const scrollToSeriesShelf = (container: HTMLElement, seriesTarget: string) => {
	const section = Array.from(
		container.querySelectorAll<HTMLElement>('[data-series-shelf]'),
	).find((element) => element.dataset.seriesShelf === seriesTarget)
	if (!section) return
	container.scrollTop +=
		section.getBoundingClientRect().top - container.getBoundingClientRect().top
}

const BookshelfContent = (props: BookshelfContentProps) => {
	const { books, filtered, seriesTarget } = props
	const ready = !props.loading && !props.listError
	const scroller = useRef<HTMLElement>(null)
	const [showBackToTop, setShowBackToTop] = useState(false)
	const backToTop = () => {
		const element = scroller.current
		if (!element) return
		// Focus the scroll start first so keyboard focus survives the button hiding.
		element.focus({ preventScroll: true })
		const reduceMotion = window.matchMedia(
			'(prefers-reduced-motion: reduce)',
		).matches
		element.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })
	}
	useLayoutEffect(() => {
		if (!ready || seriesTarget === undefined || !scroller.current) return
		scrollToSeriesShelf(scroller.current, seriesTarget)
	}, [seriesTarget, ready])
	return (
		<div className={styles.layout}>
			<main
				ref={scroller}
				className={styles.page}
				tabIndex={-1}
				onScroll={(event) =>
					setShowBackToTop(event.currentTarget.scrollTop > 320)
				}
			>
				<BookshelfHeader books={books} onBooksSaved={props.onBooksSaved} />
				<div className={styles.intro}>
					<p className={styles.eyebrow}>あなたの本を、あなたの端末で。</p>
					<h1>本棚</h1>
					<p>
						{books.length} 冊の本 · 条件に合う本 {filtered.length} 冊
					</p>
				</div>
				<BookshelfResults {...props} />
			</main>
			{ready && (
				<footer className={styles.footer} aria-label="本棚の絞り込みと表示設定">
					<FilterControls
						query={props.query}
						setQuery={props.setQuery}
						genre={props.genre}
						setGenre={props.setGenre}
						sort={props.sort}
						setSort={props.setSort}
					/>
					{showBackToTop && (
						<button
							type="button"
							className={styles.backToTop}
							aria-label="先頭へ戻る"
							onClick={backToTop}
						>
							<Icon name="up" />
						</button>
					)}
				</footer>
			)}
		</div>
	)
}

export const Bookshelf = (props: BookshelfProps & BookshelfSaveProps) => {
	const { books } = props
	const [query, setQuery] = useState('')
	const [genre, setGenre] = useState<GenreFilter>('all')
	const [sort, setSort] = useState<BookSort>('series')
	const filtered = useMemo(
		() => filterBooks(books, { query, format: 'all', genre }),
		[books, query, genre],
	)
	return (
		<BookshelfContent
			{...props}
			filtered={filtered}
			query={query}
			setQuery={setQuery}
			genre={genre}
			setGenre={setGenre}
			sort={sort}
			setSort={setSort}
		/>
	)
}
