import { defaultStringifySearch, useNavigate } from '@tanstack/react-router'
import { memo, useCallback, useMemo, useState } from 'react'

import {
	BookshelfBook,
	SeriesSaveButton,
	ShelfItem,
} from '#components/library/BookCard'
import type { BookActions, SaveProps } from '#components/library/BookCard'
import { Carousel } from '#components/library/Carousel'
import { isPlainClick } from '#components/library/plain-click'
import {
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
	const recent = selectNewestBooks(books, 8)
	return (
		<section className={styles.section} aria-labelledby="recent-heading">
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

const INITIAL_CAROUSEL_BOOKS = 8

const SeriesCarousel = ({
	name,
	books,
	busyId,
	openBook,
	statuses,
	...save
}: SaveProps &
	BookActions & {
		name: string
		books: CloudBook[]
	}) => {
	const [expandedCount, setExpandedCount] = useState(0)
	const visibleCount = Math.min(
		books.length,
		INITIAL_CAROUSEL_BOOKS + expandedCount,
	)
	const expand = useCallback(
		() =>
			setExpandedCount((count) =>
				Math.min(
					Math.max(0, books.length - INITIAL_CAROUSEL_BOOKS),
					count + INITIAL_CAROUSEL_BOOKS,
				),
			),
		[books.length],
	)
	return (
		<Carousel
			className={styles.carousel}
			listLabel={`${name}の本`}
			prevLabel={`${name}を前へ`}
			nextLabel={`${name}を次へ`}
			onScroll={expand}
		>
			{books.map((book, index) =>
				index >= visibleCount ? (
					<li key={book.id} aria-hidden="true" />
				) : (
					<ShelfItem key={book.id} book={book} {...save}>
						<BookshelfBook
							book={book}
							busyId={busyId}
							openBook={openBook}
							statuses={statuses}
							onFocus={index === visibleCount - 1 ? expand : undefined}
						/>
					</ShelfItem>
				),
			)}
		</Carousel>
	)
}

type SeriesGroup = ReturnType<typeof groupBooks>[number]

interface SeriesShelvesProps extends SaveProps, BookActions {
	groups: SeriesGroup[]
}

// A plain anchor costs far less than Link on a 700+ shelf page. The href matches Link's output.
const seriesHref = (series: string | undefined) =>
	`/bookshelf/series${defaultStringifySearch({ name: series, from: '/bookshelf' })}`

const seriesKey = (group: SeriesGroup) =>
	group.series === undefined ? 'unassigned' : `series:${group.series}`

// The heading always renders; the carousel waits for the shared observer unless it is eager.
// Receives only a boolean, so revealing one shelf does not change the props of the others.
const SeriesShelf = memo(function SeriesShelf({
	group,
	rendered,
	observeShelf,
	openSeries,
	...props
}: Omit<SeriesShelvesProps, 'groups'> & {
	group: SeriesGroup
	rendered: boolean
	observeShelf: (key: string) => ShelfObserveRef
	openSeries: (series: string | undefined) => void
}) {
	const { busyId, openBook, statuses, savedSeries, onToggleSeries, ...save } =
		props
	const key = seriesKey(group)
	const observe = useMemo(() => observeShelf(key), [observeShelf, key])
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
						saved={
							savedSeries?.some((entry) => entry.series === saveSeries) ?? false
						}
						onToggle={onToggleSeries}
					/>
				)}
			</div>
			{rendered ? (
				<SeriesCarousel
					name={name}
					books={group.books}
					busyId={busyId}
					openBook={openBook}
					statuses={statuses}
					{...save}
				/>
			) : (
				<div className={styles.shelfPlaceholder} aria-hidden="true" />
			)}
		</section>
	)
})

const SeriesShelves = ({ groups, ...props }: SeriesShelvesProps) => {
	const { lazy, revealed, observeShelf } = useShelfReveal()
	const navigate = useNavigate()
	const openSeries = useCallback(
		(series: string | undefined) =>
			void navigate({
				to: '/bookshelf/series',
				search: { name: series, from: '/bookshelf' },
			}),
		[navigate],
	)
	return groups.map((group, index) => (
		<SeriesShelf
			key={seriesKey(group)}
			group={group}
			rendered={shouldRenderShelfBody({
				lazy,
				index,
				key: seriesKey(group),
				revealed,
			})}
			observeShelf={observeShelf}
			openSeries={openSeries}
			{...props}
		/>
	))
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
		const sorted = sortBooks(filtered, sort)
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
			groups={groupBooks(filtered)}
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
