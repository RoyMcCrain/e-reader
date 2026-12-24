import type { PendingBook } from '#components/providers/ReaderProvider'
import { Icon } from '#components/reader/Icon'

import styles from '#components/reader/Reader.module.css'

// Placeholder shown while the chosen book's file is still downloading.
export const ReaderLoading = ({
	book,
	onClose,
	message = '本をダウンロードしています…',
}: {
	book: Pick<PendingBook, 'name'>
	onClose: () => void
	message?: string
}) => {
	const title = book.name.replace(/\.(epub|zip)$/i, '')
	return (
		<section className={styles.reader} aria-label="読書画面">
			<h1 className={styles.srOnly}>{book.name}</h1>
			<header className={styles.toolbar}>
				<button aria-label="本を閉じる" title="本を閉じる" onClick={onClose}>
					<Icon name="close" />
				</button>
				<section className={styles.bookTitle} aria-label={title}>
					{title}
				</section>
			</header>
			<main className={styles.pages} aria-label="読書ページ">
				<output className={styles.message}>{message}</output>
			</main>
		</section>
	)
}
