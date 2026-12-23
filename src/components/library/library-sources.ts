import { useCallback, useState, useSyncExternalStore } from 'react'

import { createLoadStore, useLoadStore } from '#components/library/load-store'
import { useReaderApp } from '#components/providers/ReaderProvider'
import { pickRandomBooks } from '#lib/library/bookshelf'
import {
	getCatalogSnapshot,
	reloadCatalog,
	serverCatalogSnapshot,
	subscribeCatalog,
} from '#lib/library/catalog'
import { subscribeCatalogDenied } from '#lib/library/catalog-access'
import { clearSessionCovers } from '#lib/library/cover-cache'
import {
	readCachedRecency,
	writeCachedRecency,
} from '#lib/library/device-cache'
import { readLaterStore } from '#lib/library/read-later-store'
import { clearPendingStatuses } from '#lib/library/reading-status'
import { fetchRecency } from '#lib/library/recency'
import type { CloudBook } from '#lib/library/types'

export const randomPickupLimit = 10

const pickupIds = (
	books: CloudBook[],
	current: string[],
	withPickup: boolean,
) => {
	const retained = current.filter((id) => books.some((book) => book.id === id))
	if (retained.length || !withPickup || !books.length) return retained
	return pickRandomBooks(books, randomPickupLimit).map((book) => book.id)
}

export const useCatalogScreen = ({
	release,
	withPickup = false,
}: {
	release?: () => void
	withPickup?: boolean
}) => {
	const subscribe = useCallback(
		(listener: () => void) => {
			const unsubscribe = subscribeCatalog(listener)
			return () => {
				unsubscribe()
				release?.()
			}
		},
		[release],
	)
	const snapshot = useSyncExternalStore(
		subscribe,
		getCatalogSnapshot,
		() => serverCatalogSnapshot,
	)
	const [pickedIds, setPickedIds] = useState<string[]>([])
	const books = snapshot.books
	const selectedIds = pickupIds(books, pickedIds, withPickup)
	if (
		selectedIds.length !== pickedIds.length ||
		selectedIds.some((id, index) => id !== pickedIds[index])
	)
		setPickedIds(selectedIds)
	const byId = new Map(books.map((book) => [book.id, book]))
	return {
		books,
		loading: snapshot.loading,
		listError: snapshot.loading || books.length ? '' : snapshot.error,
		listNotice: books.length ? snapshot.error : '',
		retry: () => void reloadCatalog(),
		random: selectedIds.flatMap((id) => {
			const book = byId.get(id)
			return book ? [book] : []
		}),
		reroll: () =>
			setPickedIds(
				pickRandomBooks(books, randomPickupLimit).map((book) => book.id),
			),
	}
}

// Read-later sources are shared across screens; mutations update them optimistically.
// Session covers must not outlive the denial that ended their session.
subscribeCatalogDenied(() => void clearSessionCovers().catch(() => undefined))
subscribeCatalogDenied(clearPendingStatuses)

export const useReadLaterSources = () => {
	const snapshot = useSyncExternalStore(
		readLaterStore.subscribe,
		readLaterStore.getSnapshot,
		readLaterStore.getSnapshot,
	)
	return {
		sources: snapshot.sources,
		ready: snapshot.ready,
		reload: readLaterStore.reload,
	}
}

interface RecencyView {
	values?: Record<string, number>
	failed: boolean
}

// keepPrevious keeps the last read positions when a refetch fails, instead of clearing them.
const createRecencyStore = (keepPrevious: boolean) =>
	createLoadStore<RecencyView>({
		initial: { failed: false },
		load: (signal, previous) =>
			fetchRecency(signal).then((values) => {
				if (values) {
					writeCachedRecency(values)
					return { values, failed: false }
				}
				return {
					values: keepPrevious ? previous.values : readCachedRecency(),
					failed: true,
				}
			}),
		watch: (announce) => {
			const cached = readCachedRecency()
			if (cached) announce({ values: cached, failed: false })
			return () => undefined
		},
	})

// Counts reader closes during render (derived from props, no I/O), so a close can reload.
export const useReaderCloses = () => {
	const { file } = useReaderApp()
	const [seen, setSeen] = useState({ file, closes: 0 })
	if (seen.file === file) return seen.closes
	const closed = seen.file !== undefined && file === undefined
	const closes = seen.closes + (closed ? 1 : 0)
	setSeen({ file, closes })
	return closes
}

// Loads on mount and, when reloadOnClose is set, again after each reader close.
export const useRecency = ({
	keepPrevious,
	reloadOnClose,
}: {
	keepPrevious: boolean
	reloadOnClose: boolean
}) => {
	const [store] = useState(() => createRecencyStore(keepPrevious))
	const closes = useReaderCloses()
	const { value, loading } = useLoadStore(store, reloadOnClose ? closes : 0)
	return {
		values: value.values,
		failed: !loading && value.failed,
		loading,
		reload: () => void store.reload(),
	}
}
