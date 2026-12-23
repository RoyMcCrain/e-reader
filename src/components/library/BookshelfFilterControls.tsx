import type { BookshelfFilterControlsProps } from '#components/library/bookshelf-types'
import { genreFilterOptions, parseGenreFilter } from '#lib/library/genres'
import {
	parseStatusFilter,
	statusFilterOptions,
} from '#lib/library/reading-status'

import styles from '#components/library/Bookshelf.module.css'

export const BookshelfFilterControls = ({
	query,
	setQuery,
	genre,
	setGenre,
	status,
	setStatus,
	statusDisabled,
	sort,
	setSort,
}: BookshelfFilterControlsProps) => {
	const clear = () => {
		setQuery('')
		setGenre('all')
		setStatus('all')
	}
	return (
		<div className={styles.filters}>
			<label className={styles.searchField}>
				タイトル・シリーズ・著者で検索
				<input
					type="search"
					value={query}
					onChange={(event) => setQuery(event.currentTarget.value)}
				/>
			</label>
			<label>
				表示順
				<select
					aria-label="表示順"
					value={sort}
					onChange={(event) =>
						setSort(event.currentTarget.value as typeof sort)
					}
				>
					<option value="series">シリーズ別</option>
					<option value="newest">新しい順</option>
					<option value="title">タイトル順</option>
				</select>
			</label>
			<label>
				ジャンル
				<select
					aria-label="ジャンル"
					value={genre}
					onChange={(event) =>
						setGenre(parseGenreFilter(event.currentTarget.value) ?? 'all')
					}
				>
					{genreFilterOptions.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</select>
			</label>
			<label>
				読書状態
				<select
					aria-label="読書状態"
					value={statusDisabled ? 'all' : status}
					disabled={statusDisabled}
					onChange={(event) =>
						setStatus(parseStatusFilter(event.currentTarget.value) ?? 'all')
					}
				>
					{statusFilterOptions.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</select>
			</label>
			{(query || genre !== 'all' || status !== 'all') && (
				<button className={styles.clearButton} onClick={clear}>
					条件をクリア
				</button>
			)}
		</div>
	)
}
