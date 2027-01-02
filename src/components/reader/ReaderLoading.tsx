import { DownloadStatus } from '#components/DownloadStatus'
import type { PendingBook } from '#components/providers/ReaderProvider'
import { Icon } from '#components/reader/Icon'
import { fileBaseName } from '#lib/library/file-name'

import styles from '#components/reader/Reader.module.css'

// Placeholder shown while the chosen book's file is still downloading.
export const ReaderLoading = ({
	book,
	onClose,
}: {
	book: Pick<PendingBook, 'name'>
	onClose: () => void
}) => {
	const title = fileBaseName(book.name)
	return (
		<div className={styles.reader} data-reader-root>
			<header className={styles.toolbar}>
				<button aria-label="本を閉じる" title="本を閉じる" onClick={onClose}>
					<Icon name="close" />
				</button>
				<section className={styles.bookTitle} aria-label={title}>
					{title}
				</section>
			</header>
			<main className={styles.pages} aria-label="読書ページ">
				<h1 className={styles.srOnly}>{book.name}</h1>
				<DownloadStatus className={styles.message} />
			</main>
		</div>
	)
}
