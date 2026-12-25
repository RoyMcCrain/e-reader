import { useCallback, useState, useSyncExternalStore } from 'react'

import { createLoadStore, useLoadStore } from '#components/library/load-store'
import { useReaderApp } from '#components/providers/ReaderProvider'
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

export const useCatalogScreen = ({ release }: { release?: () => void }) => {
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
	const books = snapshot.books
	return {
		books,
		loading: snapshot.loading,
		listError: snapshot.loading || books.length ? '' : snapshot.error,
		listNotice: books.length ? snapshot.error : '',
		retry: () => void reloadCatalog(),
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
