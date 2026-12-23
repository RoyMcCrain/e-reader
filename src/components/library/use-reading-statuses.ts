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
	type StoredStatus,
} from '#lib/library/reading-status'

export interface StatusView {
	statuses?: ReadingStatuses
	failed: boolean
}

export const createReadingStatusStore = () =>
	createLoadStore<StatusView>({
		initial: { failed: false },
		load: async (signal, previous) => {
			await waitStatusWrites()
			await flushStatusWrites(signal)
			const result = await fetchStatuses(signal)
			if (result.ok) return { statuses: result.statuses, failed: false }
			if (result.denied) return { failed: true }
			return { statuses: previous.statuses, failed: true }
		},
		watch: (announce) =>
			subscribeCatalogDenied(() => announce({ failed: true })),
	})

export interface StatusUi {
	savingIds: ReadonlySet<string>
	setSaving: (bookId: string, saving: boolean) => void
	setError: (error: string) => void
}

const statusWrite = (status: BookStatus): StatusWrite =>
	status === 'unread' ? { op: 'unread' } : { op: status }

const withStatus = (
	statuses: ReadingStatuses | undefined,
	bookId: string,
	status: BookStatus,
): ReadingStatuses | undefined => {
	if (!statuses) return undefined
	const next: Record<string, StoredStatus> = { ...statuses }
	if (status === 'unread') delete next[bookId]
	else next[bookId] = status
	return next
}

export const updateReadingStatus = async (
	store: LoadStore<StatusView>,
	ui: StatusUi,
	bookId: string,
	status: BookStatus,
) => {
	const initial = store.getSnapshot().value
	if (!initial.statuses || ui.savingIds.has(bookId)) return
	ui.setError('')
	ui.setSaving(bookId, true)
	const previous = initial.statuses[bookId]
	store.update((current) => ({
		...current,
		statuses: withStatus(current.statuses, bookId, status),
	}))
	const pending = takePendingStatus(bookId)
	try {
		if (await writeStatus(bookId, statusWrite(status)).catch(() => false))
			return
		store.update((current) => ({
			...current,
			statuses: withStatus(current.statuses, bookId, previous ?? 'unread'),
		}))
		restorePendingStatus(bookId, pending)
		ui.setError('読書状態を保存できませんでした。')
	} finally {
		ui.setSaving(bookId, false)
	}
}

export const useReadingStatuses = () => {
	const [store] = useState(() => createReadingStatusStore())
	const closes = useReaderCloses()
	const { value, loading } = useLoadStore(store, closes)
	const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set())
	const savingRef = useRef<ReadonlySet<string>>(new Set())
	const [error, setError] = useState('')
	const setSaving = useCallback((bookId: string, saving: boolean) => {
		const next = new Set(savingRef.current)
		if (saving) next.add(bookId)
		else next.delete(bookId)
		savingRef.current = next
		setSavingIds(next)
	}, [])
	const setStatus = useCallback(
		(bookId: string, status: BookStatus) =>
			updateReadingStatus(
				store,
				{ savingIds: savingRef.current, setSaving, setError },
				bookId,
				status,
			),
		[store, setSaving],
	)
	return {
		statuses: value.statuses,
		failed: !loading && value.failed,
		setStatus,
		savingIds,
		error,
	}
}
