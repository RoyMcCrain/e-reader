import type { BookGenre } from './genres'

export interface CloudBook {
	id: string
	name: string
	title?: string
	format: 'epub' | 'zip'
	size: number
	series?: string
	author?: string
	authors?: string[]
	uploadedAt?: string
	hasCover?: boolean
	genre?: BookGenre
}

export interface LibraryResponse {
	books: CloudBook[]
}
