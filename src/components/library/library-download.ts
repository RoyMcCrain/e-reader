import type { Dispatch, SetStateAction } from 'react'

import type { LibraryProps } from '#components/library/library-types'
import type { PendingBook } from '#components/providers/ReaderProvider'
import { openCloudBookFile } from '#lib/library/open-cloud-book'
import type { CloudBook } from '#lib/library/types'

// Returns the release callback; it only runs on denial or unmount, never during render.
export const releasePendingReader =
	(cancelPending: LibraryProps['cancelPending']) => () => {
		cancelPending.current?.()
		cancelPending.current = null
	}

export interface DownloadActions {
	setBusyId: (id: string) => void
	setDownloadError: (message: string) => void
	setFile: (file: File) => void
	setPendingBook?: Dispatch<SetStateAction<PendingBook | undefined>>
}

// Only the bookshelf and series presentations show the pending reader.
export const pendingReaderFor = (
	presentation: NonNullable<LibraryProps['presentation']>,
	setPendingBook: DownloadActions['setPendingBook'],
) =>
	presentation === 'bookshelf' || presentation === 'series'
		? setPendingBook
		: undefined

// Clears the pending reader only while it still belongs to this activation.
const clearPendingBook = (actions: DownloadActions, cancel: () => void) =>
	actions.setPendingBook?.((current) =>
		current?.cancel === cancel ? undefined : current,
	)

export const openCloudBook = async (
	book: CloudBook,
	actions: DownloadActions,
	cancelPending: LibraryProps['cancelPending'],
) => {
	const controller = new AbortController()
	const cancel = () => {
		if (cancelPending.current !== cancel) return
		cancelPending.current = null
		controller.abort()
		actions.setBusyId('')
		clearPendingBook(actions, cancel)
	}
	// Claim synchronously so a second activation sees the claim before any await.
	cancelPending.current = cancel
	actions.setBusyId(book.id)
	actions.setDownloadError('')
	actions.setPendingBook?.({ name: book.name, cancel })
	try {
		await openCloudBookFile({
			book,
			signal: controller.signal,
			setFile: actions.setFile,
			setDownloadError: actions.setDownloadError,
		})
	} finally {
		if (cancelPending.current === cancel) cancelPending.current = null
		if (!controller.signal.aborted) {
			actions.setBusyId('')
			clearPendingBook(actions, cancel)
		}
	}
}
