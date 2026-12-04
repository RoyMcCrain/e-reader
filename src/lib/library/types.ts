import type { BookGenre } from './genres'

export interface CloudBook {
	id: string
	name: string
	format: 'epub' | 'zip'
	size: number
	series?: string
	nameKana?: string
	seriesKana?: string
	author?: string
	authors?: string[]
	uploadedAt?: string
	hasCover?: boolean
	genre?: BookGenre
}

export interface LibraryResponse {
	books: CloudBook[]
}
