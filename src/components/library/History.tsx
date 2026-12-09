import { Link } from '@tanstack/react-router'

import {
	BookshelfBook,
	BookCover,
	LibraryStateMessage,
	LocalFileButton,
} from '#components/library/Bookshelf'
import type { BookshelfProps } from '#components/library/Bookshelf'
import { useRecency } from '#components/library/library-sources'
import { ResumeToggle } from '#components/library/ResumeToggle'
import { Icon } from '#components/reader/Icon'
import { formatReadAt, selectHistoryEntries } from '#lib/library/bookshelf'
import type { HistoryEntry } from '#lib/library/bookshelf'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Bookshelf.module.css'

const HistoryTime = ({ readAt }: { readAt: number }) => (
	<time dateTime={new Date(readAt).toISOString()}>{formatReadAt(readAt)}</time>
)

const SeriesEntry = ({
	entry,
}: {
	entry: Extract<HistoryEntry, { kind: 'series' }>
}) => (
	<li>
		<Link
			className={styles.book}
			to="/bookshelf/series"
			search={{ name: entry.series, from: '/history' }}
			aria-label={`${entry.series}、${entry.books.length}冊、最後に読んだ ${formatReadAt(entry.readAt)}`}
		>
			<BookCover book={entry.representative} />
		</Link>
		<p className={styles.cardTitle}>
			<Link
				to="/bookshelf/series"
				search={{ name: entry.series, from: '/history' }}
			>
				{entry.series}
			</Link>
		</p>
		<p>
			{entry.books.length} 冊 · <HistoryTime readAt={entry.readAt} />
		</p>
	</li>
)

const BookEntry = ({
	entry,
	busyId,
	openBook,
}: {
	entry: Extract<HistoryEntry, { kind: 'book' }>
	busyId: string
	openBook: (book: CloudBook) => void
}) => (
	<li>
		<BookshelfBook book={entry.book} busyId={busyId} openBook={openBook} />
		<p>
			<HistoryTime readAt={entry.readAt} />
		</p>
	</li>
)

interface HistoryBodyProps {
	recent: ReturnType<typeof useRecency>
	entries: HistoryEntry[]
	hasHistory: boolean
	busyId: string
	openBook: (book: CloudBook) => void
}

const HistoryBody = ({
	recent,
	entries,
	hasHistory,
	busyId,
	openBook,
}: HistoryBodyProps) => {
	if (recent.loading || recent.values === undefined) {
		return recent.failed ? (
			<div>
				<p>読書履歴を取得できませんでした。</p>
				<button onClick={recent.reload}>再試行</button>
			</div>
		) : (
			<p>読書履歴を確認しています…</p>
		)
	}
	return (
		<section className={styles.section} aria-labelledby="history-heading">
			<div className={styles.sectionHead}>
				<h2 id="history-heading">読書履歴</h2>
				<span>{entries.length} 件</span>
			</div>
			{entries.length ? (
				<ul className={styles.grid}>
					{entries.map((entry) =>
						entry.kind === 'series' ? (
							<SeriesEntry key={`series:${entry.series}`} entry={entry} />
						) : (
							<BookEntry
								key={entry.book.id}
								entry={entry}
								busyId={busyId}
								openBook={openBook}
							/>
						),
					)}
				</ul>
			) : (
				<p>
					{hasHistory
						? '読んだ本は見つかりません。'
						: 'まだ読んだ本がありません。'}
				</p>
			)}
		</section>
	)
}

export const History = ({
	books,
	loading,
	listError,
	retry,
	busyId,
	openBook,
	downloadError,
}: BookshelfProps) => {
	// Reloads when the reader closes; a refetch shows the checking state, like the first load.
	const recent = useRecency({ keepPrevious: false, reloadOnClose: true })
	const recency = recent.loading ? undefined : recent.values
	const entries = recency ? selectHistoryEntries(books, recency) : []
	const hasHistory = recency !== undefined && Object.keys(recency).length > 0
	const ready = !loading && !listError
	return (
		<div className={styles.layout}>
			<header className={styles.header}>
				<a className={styles.brand} href="/">
					<strong className={styles.mark}>栞</strong>
					<span>BOOKSHELF</span>
				</a>
				<nav className={styles.shelfNav} aria-label="メインナビゲーション">
					<Link
						to="/bookshelf"
						search={{ from: undefined }}
						aria-label="本棚"
						title="本棚"
					>
						<Icon name="toc" />
					</Link>
					<LocalFileButton iconOnly />
					<ResumeToggle />
					<Link
						to="/config"
						search={{ from: '/history', name: undefined, origin: undefined }}
						aria-label="設定"
						title="設定"
					>
						<Icon name="settings" />
					</Link>
				</nav>
			</header>
			<main className={styles.page}>
				<div className={styles.intro}>
					<p className={styles.eyebrow}>あなたの本を、あなたの端末で。</p>
					<h1>最近読んだ本</h1>
					<p>
						{entries.length} 件 ·
						シリーズと書籍を合わせて、最後に読んだ順に表示します
					</p>
				</div>
				<LibraryStateMessage
					loading={loading}
					listError={listError}
					retry={retry}
				/>
				{ready && (
					<HistoryBody
						recent={recent}
						entries={entries}
						hasHistory={hasHistory}
						busyId={busyId}
						openBook={openBook}
					/>
				)}
				{ready && recency !== undefined && (
					<>
						{busyId && <output>本をダウンロードしています…</output>}
						{downloadError && <p role="alert">{downloadError}</p>}
					</>
				)}
			</main>
		</div>
	)
}
