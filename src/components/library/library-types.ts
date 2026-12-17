import type { RefObject } from 'react'

export type SeriesFrom = '/' | '/bookshelf' | '/history'

export interface LibraryProps {
	cancelPending: RefObject<(() => void) | null>
	presentation?: 'list' | 'bookshelf' | 'series' | 'history'
	seriesName?: string
	seriesTarget?: string
	seriesFrom?: SeriesFrom
}
