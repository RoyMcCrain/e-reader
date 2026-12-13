import { Link } from '@tanstack/react-router'

import { BookCover } from '#components/library/BookCard'
import { Carousel } from '#components/library/Carousel'
import type { RelatedSeriesEntry } from '#lib/library/bookshelf'

import styles from '#components/library/Bookshelf.module.css'

export const RelatedSeriesCarousel = ({
	entries,
	from,
}: {
	entries: RelatedSeriesEntry[]
	from?: '/' | '/bookshelf' | '/history'
}) => (
	<Carousel
		className={styles.carousel}
		listLabel="同じ著者の別シリーズの一覧"
		prevLabel="同じ著者の別シリーズを前へ"
		nextLabel="同じ著者の別シリーズを次へ"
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
