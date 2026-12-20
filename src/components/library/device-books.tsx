import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'

import type { SavedBook } from '#lib/library/read-later'

const DeviceBooksContext = createContext<ReadonlySet<string>>(new Set())

export const DeviceBooksProvider = ({
	bookIds,
	children,
}: {
	bookIds: ReadonlySet<string>
	children: ReactNode
}) => (
	<DeviceBooksContext.Provider value={bookIds}>
		{children}
	</DeviceBooksContext.Provider>
)

export const useOnDevice = (bookId: string) =>
	useContext(DeviceBooksContext).has(bookId)

export const deviceBookIdsOf = (savedBooks: SavedBook[]) =>
	new Set(savedBooks.filter((save) => save.local).map((save) => save.bookId))
