import { useHydrated } from '@tanstack/react-router'
import {
	useCallback,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'

import type {
	BookshelfContentProps,
	BookshelfProps,
	BookshelfSaveProps,
} from '#components/library/bookshelf-types'
import { BookshelfFilterControls } from '#components/library/BookshelfFilterControls'
import { BookshelfResults } from '#components/library/BookshelfResults'
import { LibraryEditor } from '#components/library/LibraryEditor'
import { LibraryHeader } from '#components/library/LibraryHeader'
import { useReadingStatuses } from '#components/library/use-reading-statuses'
import { Icon } from '#components/reader/Icon'
import { filterBooks } from '#lib/library/bookshelf'
import type { BookSort } from '#lib/library/bookshelf'
import type { GenreFilter } from '#lib/library/genres'
import { countStatuses } from '#lib/library/reading-status'
import type { StatusFilter } from '#lib/library/reading-status'
import {
	DEFAULT_SHELF_VIEW,
	readShelfView,
	writeShelfView,
} from '#lib/library/shelf-view'

import styles from '#components/library/Bookshelf.module.css'

export type {
	BookshelfProps,
	BookshelfSaveProps,
} from '#components/library/bookshelf-types'

// Exact match on the group key; the name is never interpolated into a selector.
// Moves only the shelf's own overflow container, so the page above it stays put.
const scrollToSeriesShelf = (container: HTMLElement, seriesTarget: string) => {
	const section = Array.from(
		container.querySelectorAll<HTMLElement>('[data-series-shelf]'),
	).find((element) => element.dataset.seriesShelf === seriesTarget)
	if (!section) return
	const align = () => {
		container.scrollTop +=
			section.getBoundingClientRect().top -
			container.getBoundingClientRect().top
	}
	align()
	// Lazy shelves can finish layout just after navigation; realign once they settle.
	requestAnimationFrame(() => requestAnimationFrame(align))
}

const shelfFooterStorageKey = 'shiori.bookshelf.footer-collapsed.v1'

const readShelfFooterCollapsed = () => {
	try {
		const stored = globalThis.localStorage?.getItem(shelfFooterStorageKey)
		return stored === null || stored === undefined ? null : stored === '1'
	} catch {
		return null
	}
}

const compactFooterQuery = '(max-height: 780px) and (pointer: coarse)'
const subscribeCompactFooter = (onChange: () => void) => {
	const media = globalThis.matchMedia?.(compactFooterQuery)
	if (!media) return () => {}
	media.addEventListener('change', onChange)
	return () => media.removeEventListener('change', onChange)
}
const compactFooterMatches = () =>
	globalThis.matchMedia?.(compactFooterQuery).matches ?? false

const BookshelfContent = (props: BookshelfContentProps) => {
	const { books, filtered, seriesTarget, statuses, statusFailed } = props
	const statusCounts =
		statuses === undefined ? undefined : countStatuses(books, statuses)
	const ready = !props.loading && !props.listError
	const scroller = useRef<HTMLElement>(null)
	const backToTopShown = useRef(false)
	const [showBackToTop, setShowBackToTop] = useState(false)
	const [storedCollapsed, setFooterCollapsed] = useState(
		readShelfFooterCollapsed,
	)
	const compactFooter = useSyncExternalStore(
		subscribeCompactFooter,
		compactFooterMatches,
		() => false,
	)
	// Expanded until hydration so the server HTML and the first client render agree.
	const footerCollapsed = useHydrated() && (storedCollapsed ?? compactFooter)
	const footerToggleLabel = footerCollapsed
		? '表示設定を開く'
		: '表示設定を隠す'
	const toggleFooter = () => {
		const next = !footerCollapsed
		setFooterCollapsed(next)
		try {
			globalThis.localStorage?.setItem(shelfFooterStorageKey, next ? '1' : '0')
		} catch {
			// Storage can be disabled or full; the toggle still works in memory.
		}
	}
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
	const updateBackToTop = (element: HTMLElement) => {
		const show = element.scrollTop > 320
		if (backToTopShown.current === show) return
		backToTopShown.current = show
		setShowBackToTop(show)
	}
	// Positions the shelf when the page becomes ready or the target changes, before paint.
	const attachScroller = useCallback(
		(element: HTMLElement | null) => {
			scroller.current = element
			if (element && ready && seriesTarget !== undefined)
				scrollToSeriesShelf(element, seriesTarget)
		},
		[ready, seriesTarget],
	)
	return (
		<div className={styles.layout}>
			<LibraryHeader current="/bookshelf">
				<LibraryEditor books={books} />
			</LibraryHeader>
			<main
				ref={attachScroller}
				className={styles.page}
				tabIndex={-1}
				onScroll={(event) => updateBackToTop(event.currentTarget)}
			>
				<div className={styles.intro}>
					<p className={styles.eyebrow}>あなたの本を、あなたの端末で。</p>
					<h1>本棚</h1>
					<p>
						{books.length} 冊の本 · 条件に合う本 {filtered.length} 冊
					</p>
					{statusCounts && (
						<p>
							未読 {statusCounts.unread} 冊 · 途中 {statusCounts.reading} 冊 ·
							完了 {statusCounts.finished} 冊
						</p>
					)}
					{!statuses && statusFailed && <p>読書状態を取得できません。</p>}
				</div>
				<BookshelfResults {...props} />
			</main>
			<div className={styles.footerArea} data-collapsed={footerCollapsed}>
				<button
					type="button"
					className={styles.footerToggle}
					aria-label={footerToggleLabel}
					title={footerToggleLabel}
					aria-controls="bookshelf-footer"
					aria-expanded={!footerCollapsed}
					onClick={toggleFooter}
				>
					<Icon
						name={footerCollapsed ? 'panel-bottom-open' : 'panel-bottom-close'}
					/>
				</button>
				<footer
					id="bookshelf-footer"
					className={styles.footer}
					aria-label="本棚の絞り込みと表示設定"
				>
					<BookshelfFilterControls
						query={props.query}
						setQuery={props.setQuery}
						genre={props.genre}
						setGenre={props.setGenre}
						status={props.status}
						setStatus={props.setStatus}
						statusDisabled={props.statusDisabled}
						sort={props.sort}
						setSort={props.setSort}
					/>
				</footer>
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
			</div>
		</div>
	)
}

export const Bookshelf = (props: BookshelfProps & BookshelfSaveProps) => {
	const { books } = props
	const [query, setQuery] = useState('')
	const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
	const { statuses, failed: statusFailed } = useReadingStatuses()
	const [shelfView, setShelfView] = useState(readShelfView)
	// Defaults until hydration so the server HTML and the first client render agree.
	const { genre, sort } = useHydrated() ? shelfView : DEFAULT_SHELF_VIEW
	const setGenre = (genre: GenreFilter) => {
		const next = { ...shelfView, genre }
		setShelfView(next)
		writeShelfView(next)
	}
	const setSort = (sort: BookSort) => {
		const next = { ...shelfView, sort }
		setShelfView(next)
		writeShelfView(next)
	}
	const status = statuses === undefined ? 'all' : statusFilter
	const filtered = useMemo(
		() => filterBooks(books, { query, format: 'all', genre, status, statuses }),
		[books, query, genre, status, statuses],
	)
	return (
		<BookshelfContent
			{...props}
			filtered={filtered}
			query={query}
			setQuery={setQuery}
			genre={genre}
			setGenre={setGenre}
			status={status}
			setStatus={setStatusFilter}
			statusDisabled={statuses === undefined}
			statuses={statuses}
			statusFailed={statusFailed}
			sort={sort}
			setSort={setSort}
		/>
	)
}
