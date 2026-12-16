import type { LibraryScreenProps } from '#components/library/library-screen'
import type { BookSort } from '#lib/library/bookshelf'
import type { GenreFilter } from '#lib/library/genres'
import type { SavedBook, SavedSeries } from '#lib/library/read-later'
import type { CloudBook } from '#lib/library/types'

export interface BookshelfProps extends LibraryScreenProps {
	seriesTarget?: string
	onBooksSaved?: (books: CloudBook[]) => void
}

export interface BookshelfSaveProps {
	savedIds: Set<string>
	onToggleSave: (book: CloudBook) => void
	savedBooks: SavedBook[]
	savedSeries: SavedSeries[]
	onToggleSeries: (series: string) => void
	onRemoveSeries: (series: string) => void
	onRemoveSave: (id: string) => void
	onOpenSave: (save: SavedBook) => void
}

export interface BookshelfFilterControlsProps {
	query: string
	setQuery: (value: string) => void
	genre: GenreFilter
	setGenre: (value: GenreFilter) => void
	sort: BookSort
	setSort: (value: BookSort) => void
}

export interface BookshelfContentProps
	extends BookshelfProps, BookshelfSaveProps, BookshelfFilterControlsProps {
	filtered: CloudBook[]
}
