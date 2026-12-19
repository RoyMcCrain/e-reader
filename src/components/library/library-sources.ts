import { useState, useSyncExternalStore } from 'react'

import { createLoadStore, useLoadStore } from '#components/library/load-store'
import { useReaderApp } from '#components/providers/ReaderProvider'
import { pickRandomBooks } from '#lib/library/bookshelf'
import { readCatalog } from '#lib/library/catalog'
import type { CatalogError } from '#lib/library/catalog'
import { subscribeCatalogDenied } from '#lib/library/catalog-access'
import { clearSessionCovers } from '#lib/library/cover-cache'
import { readLaterStore } from '#lib/library/read-later-store'
import { fetchRecency } from '#lib/library/recency'
import type { CloudBook } from '#lib/library/types'

export const randomPickupLimit = 10

interface CatalogView {
	books: CloudBook[]
	random: CloudBook[]
	error: '' | CatalogError
}

const cleared: CatalogView = { books: [], random: [], error: '' }
const denied: CatalogView = { ...cleared, error: 'auth' }

// `release` runs on denial and when the screen unmounts, so a pending reader or download is dropped.
// Each screen owns one store; a reload aborts the read it supersedes.
export const useCatalogScreen = ({
	release,
	withPickup = false,
}: {
	release?: () => void
	withPickup?: boolean
}) => {
	const [store] = useState(() =>
		createLoadStore<CatalogView>({
			initial: cleared,
			load: (signal) =>
				readCatalog(signal)
					.catch(() => ({ ok: false, error: 'offline' }) as const)
					.then((result) =>
						result.ok
							? {
									books: result.books,
									random: withPickup
										? pickRandomBooks(result.books, randomPickupLimit)
										: [],
									error: '' as const,
								}
							: { ...cleared, error: result.error },
					),
			watch: (announce) => {
				const stop = subscribeCatalogDenied(() => {
					release?.()
					announce(denied)
				})
				return () => {
					stop()
					release?.()
				}
			},
		}),
	)
	const { value, loading } = useLoadStore(store)
	return {
		books: value.books,
		random: value.random,
		loading,
		listError: loading ? '' : value.error,
		retry: () => void store.reload(),
		setBooks: (books: CloudBook[]) =>
			store.update((view) => ({ ...view, books })),
		reroll: () =>
			store.update((view) => ({
				...view,
				random: pickRandomBooks(view.books, randomPickupLimit),
			})),
	}
}

// Read-later sources are shared across screens; mutations update them optimistically.
// A catalog denial also drops shared cloud save state instead of showing it to another account.
subscribeCatalogDenied(readLaterStore.clearRemote)
// Session covers must not outlive the denial that ended their session.
subscribeCatalogDenied(() => void clearSessionCovers().catch(() => undefined))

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
				if (values) return { values, failed: false }
				return keepPrevious
					? { values: previous.values, failed: true }
					: { failed: true }
			}),
	})

// Counts reader closes during render (derived from props, no I/O), so a close can reload.
const useReaderCloses = () => {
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
