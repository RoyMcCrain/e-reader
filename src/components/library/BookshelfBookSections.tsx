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
	seriesTarget?: string
}

const SSR_INITIAL_CAROUSEL_BOOKS = 8
const RECENT_BOOK_COUNT = 8
const TABLET_INITIAL_CAROUSEL_BOOKS = 4

const clamp = (min: number, value: number, max: number) =>
	Math.min(Math.max(value, min), max)

// Most rows start with the visible row and a partially visible next card when one fits.
// Tablet rows start with exactly four large cards that fill the width because covers are
// expensive on real devices. The sizes mirror --shelf-card-w, the page padding and the
// carousel gap in the CSS.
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

export const carouselInitialCountForWidth = (
	width: number,
	coarse: boolean,
) => {
	const { compact, spaces } = carouselLayoutForWidth(width, coarse)
	if ((compact || coarse) && width >= 640) return TABLET_INITIAL_CAROUSEL_BOOKS
	return Math.max(1, Math.ceil(spaces))
}

const carouselInitialCount = () =>
	carouselInitialCountForWidth(
		globalThis.innerWidth,
		globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
	)

export const recentInitialCountForWidth = (width: number, coarse: boolean) =>
	width >= 640 && (compactWidth(width, coarse) || coarse)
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

const ShelfCarousel = ({
	books,
	initialVisibleCount,
	busyId,
	openBook,
	statuses,
	onExpanded,
	listLabel,
	prevLabel,
	nextLabel,
	initialExpanded = false,
	initialScrollLeft = 0,
	...save
}: SaveProps &
	BookActions & {
		books: CloudBook[]
		initialVisibleCount: number
		listLabel: string
		prevLabel: string
		nextLabel: string
		onExpanded?: (scrollLeft?: number) => void
		initialExpanded?: boolean
		initialScrollLeft?: number
	}) => {
	const [expanded, setExpanded] = useState(initialExpanded)
	const visibleCount = expanded
		? books.length
		: Math.min(initialVisibleCount, books.length)
	const hiddenCount = books.length - visibleCount
	const cardStep = 'var(--shelf-card-w, clamp(140px, 18vw, 190px)) + 1.1rem'
	// Rows shorter than the viewport width would not overflow at all, so the spacer also
	// reserves enough width to keep the track scrollable and touch expansion reachable.
	const hiddenBasis = `max(calc(${hiddenCount} * (${cardStep}) - 1.1rem), calc(100% + 1rem - ${visibleCount} * (${cardStep})))`
	const expand = useCallback(
		(scrollLeft?: number) => {
			setExpanded(true)
			onExpanded?.(scrollLeft)
		},
		[onExpanded],
	)
	return (
		<Carousel
			className={styles.carousel}
			listLabel={listLabel}
			prevLabel={prevLabel}
			nextLabel={nextLabel}
			initialScrollLeft={initialScrollLeft}
			onScroll={expand}
		>
			{books.slice(0, visibleCount).map((book, index) => (
				<ShelfItem key={book.id} book={book} {...save}>
					<BookshelfBook
						book={book}
						busyId={busyId}
						openBook={openBook}
						statuses={statuses}
						onFocus={index === visibleCount - 1 ? () => expand() : undefined}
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
	seriesTarget?: string
}

type SeriesShelfProps = Omit<
	SeriesShelvesProps,
	'groups' | 'savedSeries' | 'seriesTarget'
> & {
	group: SeriesGroup
	index: number
	lazy: boolean
	forceVisible: boolean
	seriesSaved: boolean
	observeShelf: (
		key: string,
		setVisible: (visible: boolean) => void,
	) => ShelfObserveRef
	markShelfExpanded: (key: string, scrollLeft?: number) => void
	openSeries: (series: string | undefined) => void
	initialVisibleCount: number
	initialExpanded: boolean
	initialScrollLeft: number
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

const SeriesShelf = memo(function SeriesShelf({
	group,
	index,
	lazy,
	forceVisible,
	seriesSaved,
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
		initialVisibleCount,
		initialExpanded,
		initialScrollLeft,
		...save
	} = props
	const [revealed, setRevealed] = useState(false)
	const setShelfVisible = useCallback((visible: boolean) => {
		startTransition(() => {
			setRevealed(visible)
		})
	}, [])
	const key = seriesKey(group)
	const markExpanded = useCallback(
		(scrollLeft?: number) => {
			markShelfExpanded(key, scrollLeft)
			setShelfVisible(true)
		},
		[key, markShelfExpanded, setShelfVisible],
	)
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
			/>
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
				listLabel={`${name}の本`}
				prevLabel={`${name}を前へ`}
				nextLabel={`${name}を次へ`}
				busyId={busyId}
				openBook={openBook}
				statuses={statuses}
				onExpanded={markExpanded}
				initialExpanded={initialExpanded}
				initialScrollLeft={initialScrollLeft}
				{...save}
			/>
		</section>
	)
})

type SeriesShelfChunkProps = Omit<
	SeriesShelfProps,
	'group' | 'index' | 'seriesSaved' | 'initialExpanded' | 'initialScrollLeft'
> & {
	groups: SeriesGroup[]
	savedSeriesNames: Set<string>
	startIndex: number
	chunkIndex: number
	lazy: boolean
	forceVisible: boolean
	observeShelf: (
		key: string,
		setVisible: (visible: boolean) => void,
	) => ShelfObserveRef
	isShelfExpanded: (key: string) => boolean
	carouselScrollLeft: (key: string) => number
	forceShelfVisible: (index: number, key: string) => boolean
}

// Three shelves are about one tablet viewport, so offscreen placeholders cost one element per chunk
// while a revealed chunk still mounts only a small batch of carousels.
const SERIES_CHUNK_SIZE = 3
const SERIES_CHUNK_EAGER_COUNT = 1

const seriesChunkMinHeight = (shelves: number) =>
	`calc(${shelves} * (var(--series-shelf-h) + var(--series-group-gap)))`

// Focus keeps the surrounding chunks mounted so keyboard traversal can cross virtualization boundaries.
const SeriesShelfChunk = memo(function SeriesShelfChunk({
	groups,
	savedSeriesNames,
	startIndex,
	chunkIndex,
	lazy,
	forceVisible,
	observeShelf,
	isShelfExpanded,
	carouselScrollLeft,
	forceShelfVisible,
	...props
}: SeriesShelfChunkProps) {
	const [revealed, setRevealed] = useState(false)
	const setShelfVisible = useCallback((visible: boolean) => {
		startTransition(() => {
			setRevealed(visible)
		})
	}, [])
	const key = `series-chunk:${chunkIndex}`
	const observe = useMemo(
		() =>
			lazy && chunkIndex >= SERIES_CHUNK_EAGER_COUNT
				? observeShelf(key, setShelfVisible)
				: undefined,
		[lazy, chunkIndex, key, observeShelf, setShelfVisible],
	)
	const rendered =
		forceVisible ||
		shouldRenderShelfBody({
			lazy,
			index: chunkIndex,
			revealed,
			eagerCount: SERIES_CHUNK_EAGER_COUNT,
		})
	return (
		<div
			ref={observe}
			className={styles.seriesChunk}
			style={{ minHeight: seriesChunkMinHeight(groups.length) }}
		>
			{rendered &&
				groups.map((group, offset) => {
					const index = startIndex + offset
					const saveSeries = parseReadLaterSeriesName(group.series)
					const key = seriesKey(group)
					return (
						<SeriesShelf
							key={key}
							group={group}
							index={index}
							seriesSaved={
								saveSeries !== undefined && savedSeriesNames.has(saveSeries)
							}
							lazy={lazy}
							forceVisible={forceShelfVisible(index, key)}
							observeShelf={observeShelf}
							initialExpanded={isShelfExpanded(key)}
							initialScrollLeft={carouselScrollLeft(key)}
							{...props}
						/>
					)
				})}
		</div>
	)
})

const seriesChunks = (groups: SeriesGroup[]) => {
	const chunks: { startIndex: number; groups: SeriesGroup[] }[] = []
	// Keep the final shelf in its own chunk: it stays mounted as the reverse keyboard entry point.
	const chunkedCount = Math.max(0, groups.length - 1)
	for (
		let startIndex = 0;
		startIndex < chunkedCount;
		startIndex += SERIES_CHUNK_SIZE
	) {
		chunks.push({
			startIndex,
			groups: groups.slice(
				startIndex,
				Math.min(startIndex + SERIES_CHUNK_SIZE, chunkedCount),
			),
		})
	}
	if (groups.length > 0)
		chunks.push({ startIndex: groups.length - 1, groups: groups.slice(-1) })
	return chunks
}

const SeriesShelves = ({
	groups,
	savedSeries,
	seriesTarget,
	...props
}: SeriesShelvesProps) => {
	const {
		lazy,
		observeShelf,
		markShelfExpanded,
		isShelfExpanded,
		carouselScrollLeft,
	} = useShelfReveal()
	const [focusedShelfIndex, setFocusedShelfIndex] = useState<number>()
	const showFocusedShelfWindow = useCallback((index: number) => {
		setFocusedShelfIndex(index)
	}, [])
	const savedSeriesNames = useMemo(
		() => new Set(savedSeries?.map((entry) => entry.series)),
		[savedSeries],
	)
	const initialVisibleCount = useCarouselInitialCount()
	const navigate = useNavigate()
	const openSeries = useCallback(
		(series: string | undefined) =>
			void navigate({
				to: '/bookshelf/series',
				search: { name: series, from: '/bookshelf' },
			}),
		[navigate],
	)
	const chunks = useMemo(() => seriesChunks(groups), [groups])
	const forceShelfVisible = useCallback(
		(index: number, key: string) =>
			index === groups.length - 1 ||
			(focusedShelfIndex !== undefined &&
				index >= focusedShelfIndex - 1 &&
				index <= focusedShelfIndex + 1) ||
			(seriesTarget !== undefined &&
				key ===
					(seriesTarget === '' ? 'unassigned' : `series:${seriesTarget}`)) ||
			isShelfExpanded(key),
		[groups.length, focusedShelfIndex, seriesTarget, isShelfExpanded],
	)
	return chunks.map((chunk, chunkIndex) => {
		return (
			<SeriesShelfChunk
				key={seriesKey(chunk.groups[0]!)}
				groups={chunk.groups}
				savedSeriesNames={savedSeriesNames}
				startIndex={chunk.startIndex}
				chunkIndex={chunkIndex}
				lazy={lazy}
				forceVisible={chunk.groups.some((group, offset) =>
					forceShelfVisible(chunk.startIndex + offset, seriesKey(group)),
				)}
				observeShelf={observeShelf}
				markShelfExpanded={markShelfExpanded}
				isShelfExpanded={isShelfExpanded}
				carouselScrollLeft={carouselScrollLeft}
				forceShelfVisible={forceShelfVisible}
				openSeries={openSeries}
				initialVisibleCount={initialVisibleCount}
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
	const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false
	const tabletFourColumns =
		viewportWidth >= 640 && (coarse || viewportWidth <= 1023)
	const contentWidth = Math.min(Math.max(availableWidth, 0), 1240)
	const minCard = viewportWidth <= 520 ? 0 : compact ? 120 : 145
	const columnGap = viewportWidth <= 520 ? 12.8 : compact ? 12 : 17.6
	const columns =
		viewportWidth <= 520
			? 2
			: tabletFourColumns
				? 4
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
	headerCount?: number
	onFirstFocus: (index: number) => void
	observeShelf: (
		key: string,
		setVisible: (visible: boolean) => void,
	) => ShelfObserveRef
}

// Mirrors the upload date heading (1rem text plus its margin) so unrendered first
// chunks reserve the header height too.
const UPLOAD_HEADER_HEIGHT = 34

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
	headerCount,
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
	if (!rendered)
		return (
			<div
				ref={observe}
				className={styles.gridChunk}
				style={{
					minHeight:
						estimateUploadGridHeight(books.length, columns, rowHeight, rowGap) +
						(headerCount === undefined ? 0 : UPLOAD_HEADER_HEIGHT),
				}}
				aria-hidden="true"
			/>
		)
	return (
		<div ref={observe} className={styles.gridChunk}>
			{headerCount !== undefined && (
				<h3>
					{label} <small>{headerCount} 冊</small>
				</h3>
			)}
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
						headerCount={chunkIndex === 0 ? group.books.length : undefined}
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
	seriesTarget,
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
			seriesTarget={seriesTarget}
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
