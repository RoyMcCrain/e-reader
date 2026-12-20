import type { BookSort } from './bookshelf'
import { parseGenreFilter } from './genres'
import type { GenreFilter } from './genres'

export const SHELF_VIEW_KEY = 'shiori.bookshelf.view.v1'

export interface ShelfView {
	sort: BookSort
	genre: GenreFilter
}

export const DEFAULT_SHELF_VIEW = {
	sort: 'series',
	genre: 'all',
} satisfies ShelfView

const parseSort = (value: unknown): BookSort | undefined =>
	value === 'series' || value === 'newest' || value === 'title'
		? value
		: undefined

export const readShelfView = (): ShelfView => {
	try {
		const stored = globalThis.localStorage?.getItem(SHELF_VIEW_KEY)
		if (!stored) return DEFAULT_SHELF_VIEW
		const value: unknown = JSON.parse(stored)
		if (!value || typeof value !== 'object') return DEFAULT_SHELF_VIEW
		const row = value as Record<string, unknown>
		return {
			sort: parseSort(row.sort) ?? DEFAULT_SHELF_VIEW.sort,
			genre: parseGenreFilter(row.genre) ?? DEFAULT_SHELF_VIEW.genre,
		}
	} catch {
		return DEFAULT_SHELF_VIEW
	}
}

export const writeShelfView = ({ sort, genre }: ShelfView): void => {
	try {
		globalThis.localStorage?.setItem(
			SHELF_VIEW_KEY,
			JSON.stringify({ sort, genre }),
		)
	} catch {
		// Storage can be disabled or full; the view still works in memory.
	}
}
