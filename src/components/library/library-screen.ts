import type { CloudBook } from '#lib/library/types'

export type LibraryListError = 'auth' | 'offline' | 'unavailable' | ''

export interface LibraryScreenProps {
	books: CloudBook[]
	loading: boolean
	listError: LibraryListError
	listNotice: LibraryListError
	retry: () => void
	busyId: string
	openBook: (book: CloudBook) => void
	downloadError: string
}
