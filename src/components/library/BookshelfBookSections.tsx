import { useNavigate } from '@tanstack/react-router'
import {
	memo,
	startTransition,
	useCallback,
	useMemo,
	useState,
	useSyncExternalStore,
} from 'react'

import {
	BookshelfBook,
	SeriesSaveButton,
	ShelfItem,
} from '#components/library/BookCard'
import type { BookActions, SaveProps } from '#components/library/BookCard'
import { Carousel } from '#components/library/Carousel'
import { isPlainClick } from '#components/library/plain-click'
import {
	EAGER_SHELF_COUNT,
	shouldRenderShelfBody,
	useShelfReveal,
} from '#components/library/shelf-visibility'
import type { ShelfObserveRef } from '#components/library/shelf-visibility'
import {
	formatUploadDay,
	groupBooks,
	groupBooksByUploadDate,
	selectNewestBooks,
	sortBooks,
} from '#lib/library/bookshelf'
import type { BookSort, UploadDateGroup } from '#lib/library/bookshelf'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Bookshelf.module.css'

export const RecentBooks = ({
	books,
	busyId,
	openBook,
	statuses,
	...save
}: BookActions & SaveProps & { books: CloudBook[] }) => {
	const recent = useMemo(
		() => selectNewestBooks(books, RECENT_BOOK_COUNT),
		[books],
	)
	const initialVisibleCount = useRecentInitialCount()
	const rowCapacity = useCarouselRowCapacity()
	return (
		<section
			className={`${styles.section} ${styles.recentSection}`}
			aria-labelledby="recent-heading"
		>
			<div className={styles.sectionHead}>
				<h2 id="recent-heading">最近アップロードされた本</h2>
				<span>{`最大${RECENT_BOOK_COUNT}冊`}</span>
			</div>
			{recent.length ? (
				<ShelfCarousel
					books={recent}
					initialVisibleCount={initialVisibleCount}
					rowCapacity={rowCapacity}
					listLabel="最近アップロードされた本の一覧"
					prevLabel="最近アップロードされた本を前へ"
					nextLabel="最近アップロードされた本を次へ"
					busyId={busyId}
					openBook={openBook}
					statuses={statuses}
					{...save}
				/>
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

const SSR_INITIAL_CAROUSEL_BOOKS = 8
const RECENT_BOOK_COUNT = 8
const TABLET_INITIAL_CAROUSEL_BOOKS = 4

const clamp = (min: number, value: number, max: number) =>
	Math.min(Math.max(value, min), max)

// Most rows start with the visible row and a partially visible next card when one fits.
// Compact tablet rows start with four cards because covers are expensive on real devices.
// The sizes mirror --shelf-card-w, the page padding and the carousel gap in the CSS.
const compactWidth = (width: number, coarse: boolean) =>
	width < 1024 || (coarse && width <= 1400)

const carouselLayoutForWidth = (width: number, coarse: boolean) => {
	const compact = compactWidth(width, coarse)
	const margin = width >= 640 && width < 1024 ? 20 : clamp(16, width * 0.05, 80)
	const card =
		width >= 640 && compact
			? clamp(120, width * 0.12, 160)
			: clamp(140, width * 0.18, 190)
	const controls = coarse ? 0 : 96
	const track = Math.min(width - margin * 2, 1240) - controls
	return { compact, spaces: (track + 17.6) / (card + 17.6) }
}

export const carouselRowCapacityForWidth = (width: number, coarse: boolean) =>
	Math.max(1, Math.floor(carouselLayoutForWidth(width, coarse).spaces))

export const carouselInitialCountForWidth = (
	width: number,
	coarse: boolean,
) => {
	const { compact, spaces } = carouselLayoutForWidth(width, coarse)
	if (compact && width >= 640)
		return Math.min(
			TABLET_INITIAL_CAROUSEL_BOOKS,
			Math.max(1, Math.floor(spaces)),
		)
	return Math.max(1, Math.ceil(spaces))
}

const carouselInitialCount = () =>
	carouselInitialCountForWidth(
		globalThis.innerWidth,
		globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
	)

const carouselRowCapacity = () =>
	carouselRowCapacityForWidth(
		globalThis.innerWidth,
		globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
	)

export const recentInitialCountForWidth = (width: number, coarse: boolean) =>
	width >= 640 && compactWidth(width, coarse)
		? carouselInitialCountForWidth(width, coarse)
		: RECENT_BOOK_COUNT

const recentInitialCount = () =>
	recentInitialCountForWidth(
		globalThis.innerWidth,
		globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
	)

const subscribeCarouselWidth = (callback: () => void) => {
	const pointer = globalThis.matchMedia?.('(pointer: coarse)')
	globalThis.addEventListener('resize', callback)
	pointer?.addEventListener('change', callback)
	return () => {
		globalThis.removeEventListener('resize', callback)
		pointer?.removeEventListener('change', callback)
	}
}

const useCarouselInitialCount = () =>
	useSyncExternalStore(
		subscribeCarouselWidth,
		carouselInitialCount,
		() => SSR_INITIAL_CAROUSEL_BOOKS,
	)

const useRecentInitialCount = () =>
	useSyncExternalStore(
		subscribeCarouselWidth,
		recentInitialCount,
		() => SSR_INITIAL_CAROUSEL_BOOKS,
	)

const useCarouselRowCapacity = () =>
	useSyncExternalStore(
		subscribeCarouselWidth,
		carouselRowCapacity,
		() => SSR_INITIAL_CAROUSEL_BOOKS,
	)

const ShelfCarousel = ({
	books,
	initialVisibleCount,
	rowCapacity,
	busyId,
	openBook,
	statuses,
	onExpanded,
	listLabel,
	prevLabel,
	nextLabel,
	...save
}: SaveProps &
	BookActions & {
		books: CloudBook[]
		initialVisibleCount: number
		rowCapacity: number
		listLabel: string
		prevLabel: string
		nextLabel: string
		onExpanded?: () => void
	}) => {
	const [expanded, setExpanded] = useState(false)
	const visibleCount =
		expanded || books.length <= rowCapacity
			? books.length
			: Math.min(initialVisibleCount, books.length)
	const hiddenCount = books.length - visibleCount
	const hiddenBasis = `calc(${hiddenCount} * (var(--shelf-card-w, clamp(140px, 18vw, 190px)) + 1.1rem) - 1.1rem)`
	const expand = useCallback(() => {
		setExpanded(true)
		onExpanded?.()
	}, [onExpanded])
	return (
		<Carousel
			className={styles.carousel}
			listLabel={listLabel}
			prevLabel={prevLabel}
			nextLabel={nextLabel}
			onScroll={expand}
		>
			{books.slice(0, visibleCount).map((book, index) => (
				<ShelfItem key={book.id} book={book} {...save}>
					<BookshelfBook
						book={book}
						busyId={busyId}
						openBook={openBook}
						statuses={statuses}
						onFocus={index === visibleCount - 1 ? expand : undefined}
					/>
				</ShelfItem>
			))}
			{hiddenCount > 0 && (
				<li
					aria-hidden="true"
					style={{ flexBasis: hiddenBasis, width: hiddenBasis }}
				/>
			)}
		</Carousel>
	)
}

type SeriesGroup = ReturnType<typeof groupBooks>[number]

interface SeriesShelvesProps extends SaveProps, BookActions {
	groups: SeriesGroup[]
}

type SeriesShelfProps = Omit<SeriesShelvesProps, 'groups' | 'savedSeries'> & {
	group: SeriesGroup
	lazy: boolean
	index: number
	forceVisible: boolean
	seriesSaved: boolean
	observeShelf: (
		key: string,
		setVisible: (visible: boolean) => void,
	) => ShelfObserveRef
	markShelfExpanded: (key: string) => void
	openSeries: (series: string | undefined) => void
	initialVisibleCount: number
	rowCapacity: number
	onShelfFocus: (index: number) => void
}

const jsonStart = /^(?:\s|[["{\d-]|fa|nu|tr)/

// URLSearchParams percent-encodes lone surrogates as U+FFFD instead of throwing.
const encodeQueryValue = (value: string) => {
	try {
		return encodeURIComponent(value)
	} catch {
		return new URLSearchParams([['', value]]).toString().slice(1)
	}
}

// A plain anchor costs far less than Link on a 700+ shelf page. JSON-parseable
// strings stay quoted so the router does not read them as numbers or booleans.
export const seriesHref = (series: string | undefined) => {
	if (series === undefined) return '/bookshelf/series?from=%2Fbookshelf'
	let value = series
	if (jsonStart.test(series)) {
		try {
			JSON.parse(series)
			value = JSON.stringify(series)
		} catch {
			// Plain strings are used as-is.
		}
	}
	return `/bookshelf/series?name=${encodeQueryValue(value)}&from=%2Fbookshelf`
}

const seriesKey = (group: SeriesGroup) =>
	group.series === undefined ? 'unassigned' : `series:${group.series}`

// Offscreen shelves stay as measured placeholders; the heading and carousel appear before viewport entry.
// Focus keeps the surrounding shelves mounted so keyboard traversal can cross virtualization boundaries.
const SeriesShelf = memo(function SeriesShelf({
	group,
	lazy,
	index,
	forceVisible,
	observeShelf,
	markShelfExpanded,
	openSeries,
	onShelfFocus,
	...props
}: SeriesShelfProps) {
	const {
		busyId,
		openBook,
		statuses,
		onToggleSeries,
		seriesSaved,
		initialVisibleCount,
		rowCapacity,
		...save
	} = props
	const [revealed, setRevealed] = useState(false)
	const setShelfVisible = useCallback((visible: boolean) => {
		startTransition(() => {
			setRevealed(visible)
		})
	}, [])
	const key = seriesKey(group)
	const markExpanded = useCallback(() => {
		markShelfExpanded(key)
		setShelfVisible(true)
	}, [key, markShelfExpanded, setShelfVisible])
	const observe = useMemo(
		() =>
			lazy && index >= EAGER_SHELF_COUNT
				? observeShelf(key, setShelfVisible)
				: undefined,
		[lazy, index, key, observeShelf, setShelfVisible],
	)
	const rendered =
		forceVisible || shouldRenderShelfBody({ lazy, index, revealed })
	const notifyShelfFocus = useCallback(() => {
		onShelfFocus(index)
	}, [index, onShelfFocus])
	const saveSeries = parseReadLaterSeriesName(group.series)
	const name = group.series ?? 'シリーズ未設定'
	if (!rendered)
		return (
			<section
				ref={observe}
				className={`${styles.group} ${styles.seriesGroup}`}
				data-series-shelf={group.series ?? ''}
				onFocus={notifyShelfFocus}
			>
				<div className={styles.seriesShelfPlaceholder} aria-hidden="true" />
			</section>
		)
	return (
		<section
			ref={observe}
			className={`${styles.group} ${styles.seriesGroup}`}
			data-series-shelf={group.series ?? ''}
			onFocus={notifyShelfFocus}
		>
			<div className={styles.groupHeading}>
				<h3 className={styles.groupTitle}>
					<a
						href={seriesHref(group.series)}
						onClick={(event) => {
							// Modified clicks keep the browser's own handling, such as a new tab.
							if (!isPlainClick(event)) return
							event.preventDefault()
							openSeries(group.series)
						}}
					>
						{name}
					</a>{' '}
					<small>{group.books.length} 冊</small>
				</h3>
				{saveSeries !== undefined && onToggleSeries && (
					<SeriesSaveButton
						series={saveSeries}
						saved={seriesSaved}
						onToggle={onToggleSeries}
					/>
				)}
			</div>
			<ShelfCarousel
				books={group.books}
				initialVisibleCount={initialVisibleCount}
				rowCapacity={rowCapacity}
				listLabel={`${name}の本`}
				prevLabel={`${name}を前へ`}
				nextLabel={`${name}を次へ`}
				busyId={busyId}
				openBook={openBook}
				statuses={statuses}
				onExpanded={markExpanded}
				{...save}
			/>
		</section>
	)
})

const SeriesShelves = ({
	groups,
	savedSeries,
	...props
}: SeriesShelvesProps) => {
	const { lazy, observeShelf, markShelfExpanded } = useShelfReveal()
	const [focusedShelfIndex, setFocusedShelfIndex] = useState<number>()
	const showFocusedShelfWindow = useCallback((index: number) => {
		setFocusedShelfIndex(index)
	}, [])
	const savedSeriesNames = useMemo(
		() => new Set(savedSeries?.map((entry) => entry.series)),
		[savedSeries],
	)
	const initialVisibleCount = useCarouselInitialCount()
	const rowCapacity = useCarouselRowCapacity()
	const navigate = useNavigate()
	const openSeries = useCallback(
		(series: string | undefined) =>
			void navigate({
				to: '/bookshelf/series',
				search: { name: series, from: '/bookshelf' },
			}),
		[navigate],
	)
	// The last shelf stays mounted as the reverse keyboard entry point from the footer.
	return groups.map((group, index) => {
		const saveSeries = parseReadLaterSeriesName(group.series)
		return (
			<SeriesShelf
				key={seriesKey(group)}
				group={group}
				lazy={lazy}
				index={index}
				forceVisible={
					index === groups.length - 1 ||
					(focusedShelfIndex !== undefined &&
						index >= focusedShelfIndex - 1 &&
						index <= focusedShelfIndex + 1)
				}
				seriesSaved={
					saveSeries !== undefined && savedSeriesNames.has(saveSeries)
				}
				observeShelf={observeShelf}
				markShelfExpanded={markShelfExpanded}
				openSeries={openSeries}
				initialVisibleCount={initialVisibleCount}
				rowCapacity={rowCapacity}
				onShelfFocus={showFocusedShelfWindow}
				{...props}
			/>
		)
	})
}

const subscribeGridWidth = (callback: () => void) => {
	globalThis.addEventListener('resize', callback)
	const scroller = document.querySelector('main')
	if (!scroller || typeof ResizeObserver === 'undefined')
		return () => globalThis.removeEventListener('resize', callback)
	const observer = new ResizeObserver(callback)
	observer.observe(scroller)
	return () => {
		observer.disconnect()
		globalThis.removeEventListener('resize', callback)
	}
}

const gridContentWidth = () => {
	const scroller = document.querySelector('main')
	if (!scroller) return document.documentElement.clientWidth
	const style = getComputedStyle(scroller)
	return (
		scroller.clientWidth -
		Number.parseFloat(style.paddingLeft) -
		Number.parseFloat(style.paddingRight)
	)
}

// Mirrors the grid breakpoints closely enough to reserve space for unrendered chunks.
const estimateGridMetrics = (viewportWidth: number, availableWidth: number) => {
	const compact = viewportWidth >= 640 && viewportWidth <= 1023
	const contentWidth = Math.min(Math.max(availableWidth, 0), 1240)
	const minCard = viewportWidth <= 520 ? 0 : compact ? 120 : 145
	const columnGap = viewportWidth <= 520 ? 12.8 : compact ? 12 : 17.6
	const columns =
		viewportWidth <= 520
			? 2
			: Math.max(
					1,
					Math.floor((contentWidth + columnGap) / (minCard + columnGap)),
				)
	const cardWidth = (contentWidth - (columns - 1) * columnGap) / columns
	const rowHeight = (cardWidth * 4) / 3 + 48
	const rowGap = viewportWidth <= 520 ? 16 : compact ? 20 : 24
	return { columns, rowHeight, rowGap }
}

// Reserves the 3:4 covers and two-line titles for unrendered chunks.
const estimateUploadGridHeight = (
	books: number,
	columns: number,
	rowHeight: number,
	rowGap: number,
) => {
	const rows = Math.max(1, Math.ceil(books / columns))
	return rows * rowHeight + (rows - 1) * rowGap
}

type UploadGridChunkProps = Omit<
	AllBooksProps,
	'books' | 'filtered' | 'sort'
> & {
	books: CloudBook[]
	label: string
	chunkKey: string
	index: number
	lazy: boolean
	forceVisible: boolean
	columns: number
	rowHeight: number
	rowGap: number
	onFirstFocus: (index: number) => void
	observeShelf: (
		key: string,
		setVisible: (visible: boolean) => void,
	) => ShelfObserveRef
}

const UploadGridChunk = memo(function UploadGridChunk({
	books,
	label,
	chunkKey,
	index,
	lazy,
	forceVisible,
	columns,
	rowHeight,
	rowGap,
	onFirstFocus,
	observeShelf,
	...props
}: UploadGridChunkProps) {
	const { busyId, openBook, statuses, ...save } = props
	const [revealed, setRevealed] = useState(false)
	const setShelfVisible = useCallback((visible: boolean) => {
		startTransition(() => {
			setRevealed(visible)
		})
	}, [])
	const observe = useMemo(
		() =>
			lazy && index >= EAGER_SHELF_COUNT
				? observeShelf(chunkKey, setShelfVisible)
				: undefined,
		[lazy, index, chunkKey, observeShelf, setShelfVisible],
	)
	const notifyFirstFocus = useCallback(() => {
		onFirstFocus(index)
	}, [index, onFirstFocus])
	const rendered =
		forceVisible || shouldRenderShelfBody({ lazy, index, revealed })
	return (
		<div ref={observe} className={styles.gridChunk}>
			{rendered ? (
				<ul className={styles.grid} aria-label={`${label}の本`}>
					{books.map((book, bookIndex) => (
						<ShelfItem key={book.id} book={book} {...save}>
							<BookshelfBook
								book={book}
								busyId={busyId}
								openBook={openBook}
								statuses={statuses}
								onFocus={bookIndex === 0 ? notifyFirstFocus : undefined}
							/>
						</ShelfItem>
					))}
				</ul>
			) : (
				<div
					className={styles.shelfPlaceholder}
					style={{
						minHeight: estimateUploadGridHeight(
							books.length,
							columns,
							rowHeight,
							rowGap,
						),
					}}
					aria-hidden="true"
				/>
			)}
		</div>
	)
})

const GRID_CHUNK_ROWS = 4
// Small grids are cheap enough to keep whole, preserving normal list browsing.
const GRID_VIRTUALIZE_MIN_BOOKS = 48

const UploadDateShelves = ({
	groups,
	...props
}: Omit<AllBooksProps, 'books' | 'filtered' | 'sort'> & {
	groups: UploadDateGroup[]
}) => {
	const { lazy, observeShelf } = useShelfReveal()
	const [focusedChunkIndex, setFocusedChunkIndex] = useState<number>()
	const showPreviousChunk = useCallback((index: number) => {
		setFocusedChunkIndex(index)
	}, [])
	const width = useSyncExternalStore(
		subscribeGridWidth,
		gridContentWidth,
		() => 1024,
	)
	const viewportWidth = useSyncExternalStore(
		subscribeGridWidth,
		() => globalThis.innerWidth,
		() => 1024,
	)
	const { columns, rowHeight, rowGap } = estimateGridMetrics(
		viewportWidth,
		width,
	)
	const bookCount = groups.reduce(
		(count, group) => count + group.books.length,
		0,
	)
	const virtualize = lazy && bookCount >= GRID_VIRTUALIZE_MIN_BOOKS
	const chunkedGroups = useMemo(() => {
		let index = 0
		return groups.map((group) => {
			const chunkSize = virtualize
				? columns * GRID_CHUNK_ROWS
				: group.books.length
			const chunks: { books: CloudBook[]; index: number }[] = []
			for (let offset = 0; offset < group.books.length; offset += chunkSize) {
				chunks.push({
					books: group.books.slice(offset, offset + chunkSize),
					index,
				})
				index += 1
			}
			return { group, chunks }
		})
	}, [groups, columns, virtualize])
	return chunkedGroups.map(({ group, chunks }) => {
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
				{chunks.map((chunk, chunkIndex) => (
					<UploadGridChunk
						key={`${group.date ?? 'unassigned'}:${chunkIndex}`}
						books={chunk.books}
						label={label}
						chunkKey={`upload:${group.date ?? 'unassigned'}:${chunkIndex}`}
						index={chunk.index}
						lazy={virtualize}
						forceVisible={
							focusedChunkIndex !== undefined &&
							chunk.index >= focusedChunkIndex - 1 &&
							chunk.index <= focusedChunkIndex
						}
						columns={columns}
						rowHeight={rowHeight}
						rowGap={rowGap}
						onFirstFocus={showPreviousChunk}
						observeShelf={observeShelf}
						{...props}
					/>
				))}
			</section>
		)
	})
}

const AllBooksContent = ({
	books,
	filtered,
	sort,
	busyId,
	openBook,
	statuses,
	...save
}: AllBooksProps) => {
	const uploadGroups = useMemo(
		() => (sort === 'newest' ? groupBooksByUploadDate(filtered) : []),
		[filtered, sort],
	)
	const sorted = useMemo(
		() => (sort === 'title' ? sortBooks(filtered, sort) : []),
		[filtered, sort],
	)
	const seriesGroups = useMemo(
		() => (sort === 'series' ? groupBooks(filtered) : []),
		[filtered, sort],
	)
	if (books.length === 0) return <p>本はありません。</p>
	if (filtered.length === 0) return <p>条件に合う本はありません。</p>

	if (sort === 'newest')
		return (
			<UploadDateShelves
				groups={uploadGroups}
				busyId={busyId}
				openBook={openBook}
				statuses={statuses}
				{...save}
			/>
		)

	if (sort !== 'series') {
		return (
			<ul className={styles.grid} aria-label="すべての本の一覧">
				{sorted.map((book) => (
					<ShelfItem key={book.id} book={book} {...save}>
						<BookshelfBook
							book={book}
							busyId={busyId}
							openBook={openBook}
							statuses={statuses}
						/>
					</ShelfItem>
				))}
			</ul>
		)
	}

	return (
		<SeriesShelves
			groups={seriesGroups}
			busyId={busyId}
			openBook={openBook}
			statuses={statuses}
			{...save}
		/>
	)
}

export const AllBooks = (props: AllBooksProps) => (
	<section className={styles.section} aria-labelledby="all-heading">
		<h2 id="all-heading">すべての本</h2>
		<AllBooksContent {...props} />
	</section>
)
