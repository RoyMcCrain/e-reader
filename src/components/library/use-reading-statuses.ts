import { useCallback, useRef, useState } from 'react'

import { useReaderCloses } from '#components/library/library-sources'
import {
	createLoadStore,
	useLoadStore,
	type LoadStore,
} from '#components/library/load-store'
import { subscribeCatalogDenied } from '#lib/library/catalog-access'
import {
	fetchStatuses,
	flushStatusWrites,
	restorePendingStatus,
	takePendingStatus,
	waitStatusWrites,
	writeStatus,
	type BookStatus,
	type ReadingStatuses,
	type StatusWrite,
} from '#lib/library/reading-status'

export interface StatusView {
	statuses?: ReadingStatuses
	failed: boolean
}

export interface ReadingStatusDeps {
	waitWrites: () => Promise<void>
	flushWrites: (signal?: AbortSignal) => Promise<void>
	fetchAll: typeof fetchStatuses
	write: typeof writeStatus
	takePending: typeof takePendingStatus
	restorePending: typeof restorePendingStatus
}

const defaultDeps: ReadingStatusDeps = {
	waitWrites: waitStatusWrites,
	flushWrites: flushStatusWrites,
	fetchAll: fetchStatuses,
	write: writeStatus,
	takePending: takePendingStatus,
	restorePending: restorePendingStatus,
}

export const createReadingStatusStore = (deps = defaultDeps) =>
	createLoadStore<StatusView>({
		initial: { failed: false },
		load: async (signal, previous) => {
			await deps.waitWrites()
			await deps.flushWrites(signal)
			const result = await deps.fetchAll(signal)
			if (result.ok) return { statuses: result.statuses, failed: false }
			if (result.denied) return { failed: true }
			return { statuses: previous.statuses, failed: true }
		},
		watch: (announce) =>
			subscribeCatalogDenied(() => announce({ failed: true })),
	})

export interface StatusMutationControls {
	view: () => StatusView
	savingIds: ReadonlySet<string>
	markSaving: (bookId: string) => void
	unmarkSaving: (bookId: string) => void
	setError: (error: string) => void
	store: LoadStore<StatusView>
}

const statusWrite = (status: BookStatus): StatusWrite =>
	status === 'unread' ? { op: 'unread' } : { op: status }

const withStatus = (
	statuses: ReadingStatuses | undefined,
	bookId: string,
	status: BookStatus,
): ReadingStatuses => {
	const next: Record<string, Exclude<BookStatus, 'unread'>> = {
		...(statuses ?? {}),
	}
	if (status === 'unread') delete next[bookId]
	else next[bookId] = status
	return next
}

export const updateReadingStatus = async (
	controls: StatusMutationControls,
	bookId: string,
	status: BookStatus,
	deps = defaultDeps,
) => {
	const initial = controls.view()
	if (!initial.statuses || controls.savingIds.has(bookId)) return
	controls.setError('')
	controls.markSaving(bookId)
	const previous = initial.statuses[bookId]
	controls.store.update((current) => ({
		...current,
		statuses: withStatus(current.statuses, bookId, status),
	}))
	const pending = deps.takePending(bookId)
	try {
		if (await deps.write(bookId, statusWrite(status)).catch(() => false)) return
		controls.store.update((current) => ({
			...current,
			statuses: withStatus(current.statuses, bookId, previous ?? 'unread'),
		}))
		deps.restorePending(bookId, pending)
		controls.setError('読書状態を保存できませんでした。')
	} finally {
		controls.unmarkSaving(bookId)
	}
}

export const useReadingStatuses = () => {
	const [store] = useState(() => createReadingStatusStore())
	const closes = useReaderCloses()
	const { value, loading } = useLoadStore(store, closes)
	const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set())
	const savingRef = useRef<ReadonlySet<string>>(new Set())
	const [error, setError] = useState('')
	const setStatus = useCallback(
		(bookId: string, status: BookStatus) =>
			updateReadingStatus(
				{
					view: () => store.getSnapshot().value,
					savingIds: savingRef.current,
					markSaving: (id) => {
						const next = new Set(savingRef.current).add(id)
						savingRef.current = next
						setSavingIds(next)
					},
					unmarkSaving: (id) => {
						const next = new Set(savingRef.current)
						next.delete(id)
						savingRef.current = next
						setSavingIds(next)
					},
					setError,
					store,
				},
				bookId,
				status,
			),
		[store],
	)
	return {
		statuses: value.statuses,
		failed: !loading && value.failed,
		setStatus,
		savingIds,
		error,
	}
}
