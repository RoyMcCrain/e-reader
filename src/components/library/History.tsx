import { Link } from '@tanstack/react-router'

import { BookCover, BookshelfBook } from '#components/library/BookCard'
import type { LibraryScreenProps } from '#components/library/library-screen'
import { useRecency } from '#components/library/library-sources'
import { LibraryHeader } from '#components/library/LibraryHeader'
import { LibraryState } from '#components/library/LibraryState'
import { useReadingStatuses } from '#components/library/use-reading-statuses'
import { formatReadAt, selectHistoryEntries } from '#lib/library/bookshelf'
import type { HistoryEntry } from '#lib/library/bookshelf'
import type { ReadingStatuses } from '#lib/library/reading-status'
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
	statuses,
}: {
	entry: Extract<HistoryEntry, { kind: 'book' }>
	busyId: string
	openBook: (book: CloudBook) => void
	statuses?: ReadingStatuses
}) => (
	<li>
		<BookshelfBook
			book={entry.book}
			busyId={busyId}
			openBook={openBook}
			statuses={statuses}
		/>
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
	statuses?: ReadingStatuses
}

const HistoryBody = ({
	recent,
	entries,
	hasHistory,
	busyId,
	openBook,
	statuses,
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
								statuses={statuses}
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
	listNotice,
	retry,
	busyId,
	openBook,
	downloadError,
}: LibraryScreenProps) => {
	// Reloads when the reader closes; a refetch shows the checking state, like the first load.
	const recent = useRecency({ keepPrevious: false, reloadOnClose: true })
	const { statuses } = useReadingStatuses()
	const recency = recent.loading ? undefined : recent.values
	const entries = recency ? selectHistoryEntries(books, recency) : []
	const hasHistory = recency !== undefined && Object.keys(recency).length > 0
	const ready = !loading && !listError
	return (
		<div className={styles.layout}>
			<LibraryHeader current="/history" />
			<main className={styles.page}>
				<div className={styles.intro}>
					<p className={styles.eyebrow}>あなたの本を、あなたの端末で。</p>
					<h1>最近読んだ本</h1>
					<p>
						{entries.length} 件 ·
						シリーズと書籍を合わせて、最後に読んだ順に表示します
					</p>
				</div>
				<LibraryState
					loading={loading}
					listError={listError}
					listNotice={listNotice}
					retry={retry}
				/>
				{ready && (
					<HistoryBody
						recent={recent}
						entries={entries}
						hasHistory={hasHistory}
						busyId={busyId}
						openBook={openBook}
						statuses={statuses}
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
