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
import type { BookSort } from '#lib/library/bookshelf'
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
	const recent = useMemo(() => selectNewestBooks(books, 8), [books])
	return (
		<section
			className={`${styles.section} ${styles.recentSection}`}
			aria-labelledby="recent-heading"
		>
			<div className={styles.sectionHead}>
				<h2 id="recent-heading">最近アップロードされた本</h2>
				<span>最大8冊</span>
			</div>
			{recent.length ? (
				<Carousel
					className={styles.carousel}
					listLabel="最近アップロードされた本の一覧"
					prevLabel="最近アップロードされた本を前へ"
					nextLabel="最近アップロードされた本を次へ"
				>
					{recent.map((book) => (
						<ShelfItem key={book.id} book={book} {...save}>
							<BookshelfBook
								book={book}
								busyId={busyId}
								openBook={openBook}
								statuses={statuses}
							/>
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

const SSR_INITIAL_CAROUSEL_BOOKS = 8

const clamp = (min: number, value: number, max: number) =>
	Math.min(Math.max(value, min), max)

// Keeps the partially visible next card without paying for the rest of the row.
// The sizes mirror --shelf-card-w, the page padding and the carousel gap in the CSS.
const carouselInitialCount = () => {
	const width = globalThis.innerWidth
	const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false
	const compact = width < 1024 || (coarse && width <= 1400)
	const margin = width >= 640 && width < 1024 ? 20 : clamp(16, width * 0.05, 80)
	const card =
		width >= 640 && compact
			? clamp(120, width * 0.12, 160)
			: clamp(140, width * 0.18, 190)
	const controls = coarse ? 0 : 96
	const track = Math.min(width - margin * 2, 1240) - controls
	return Math.max(1, Math.ceil((track + 17.6) / (card + 17.6)))
}

const subscribeCarouselWidth = (callback: () => void) => {
	const pointer = globalThis.matchMedia?.('(pointer: coarse)')
	globalThis.addEventListener('resize', callback)
	pointer?.addEventListener('change', callback)
	return () => {
		globalThis.removeEventListener('resize', callback)
		pointer?.removeEventListener('change', callback)
	}
}

const SeriesCarousel = ({
	name,
	books,
	initialVisibleCount,
	busyId,
	openBook,
	statuses,
	onExpanded,
	...save
}: SaveProps &
	BookActions & {
		name: string
		books: CloudBook[]
		initialVisibleCount: number
		onExpanded?: () => void
	}) => {
	const [expanded, setExpanded] = useState(false)
	const visibleCount = expanded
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
			listLabel={`${name}の本`}
			prevLabel={`${name}を前へ`}
			nextLabel={`${name}を次へ`}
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
	seriesSaved: boolean
	observeShelf: (
		key: string,
		setVisible: (visible: boolean) => void,
	) => ShelfObserveRef
	markShelfExpanded: (key: string) => void
	openSeries: (series: string | undefined) => void
	initialVisibleCount: number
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

// The heading always renders; the carousel waits for the shared observer unless it is eager.
// Each shelf owns its reveal state, so revealing one shelf does not reconcile the others.
const SeriesShelf = memo(function SeriesShelf({
	group,
	lazy,
	index,
	observeShelf,
	markShelfExpanded,
	openSeries,
	...props
}: SeriesShelfProps) {
	const {
		busyId,
		openBook,
		statuses,
		onToggleSeries,
		seriesSaved,
		initialVisibleCount,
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
	const rendered = shouldRenderShelfBody({ lazy, index, revealed })
	const saveSeries = parseReadLaterSeriesName(group.series)
	const name = group.series ?? 'シリーズ未設定'
	return (
		<section
			ref={observe}
			className={`${styles.group} ${styles.seriesGroup}`}
			data-series-shelf={group.series ?? ''}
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
			{rendered ? (
				<SeriesCarousel
					name={name}
					books={group.books}
					initialVisibleCount={initialVisibleCount}
					busyId={busyId}
					openBook={openBook}
					statuses={statuses}
					onExpanded={markExpanded}
					{...save}
				/>
			) : (
				<div className={styles.shelfPlaceholder} aria-hidden="true" />
			)}
		</section>
	)
})

const SeriesShelves = ({
	groups,
	savedSeries,
	...props
}: SeriesShelvesProps) => {
	const { lazy, observeShelf, markShelfExpanded } = useShelfReveal()
	const savedSeriesNames = useMemo(
		() => new Set(savedSeries?.map((entry) => entry.series)),
		[savedSeries],
	)
	const initialVisibleCount = useSyncExternalStore(
		subscribeCarouselWidth,
		carouselInitialCount,
		() => SSR_INITIAL_CAROUSEL_BOOKS,
	)
	const navigate = useNavigate()
	const openSeries = useCallback(
		(series: string | undefined) =>
			void navigate({
				to: '/bookshelf/series',
				search: { name: series, from: '/bookshelf' },
			}),
		[navigate],
	)
	return groups.map((group, index) => {
		const saveSeries = parseReadLaterSeriesName(group.series)
		return (
			<SeriesShelf
				key={seriesKey(group)}
				group={group}
				lazy={lazy}
				index={index}
				seriesSaved={
					saveSeries !== undefined && savedSeriesNames.has(saveSeries)
				}
				observeShelf={observeShelf}
				markShelfExpanded={markShelfExpanded}
				openSeries={openSeries}
				initialVisibleCount={initialVisibleCount}
				{...props}
			/>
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

	if (sort === 'newest') {
		return uploadGroups.map((group) => {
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
									statuses={statuses}
								/>
							</ShelfItem>
						))}
					</ul>
				</section>
			)
		})
	}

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
