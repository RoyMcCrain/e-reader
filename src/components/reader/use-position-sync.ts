import { useCallback, useRef, useState, type MutableRefObject } from 'react'

import type {
	ReaderSession,
	RefreshPosition,
} from '#components/reader/reader-session'
import {
	refreshPositionSession,
	rollbackPositionSession,
} from '#lib/reader/position-session'
import {
	adoptRemotePosition,
	chooseLocalPosition,
	chooseRemotePosition,
	loadPosition,
	syncPosition,
	type RemotePosition,
} from '#lib/reader/positions'
import { syncStatusText } from '#lib/reader/sync-presentation'

const statusMessage = (status: string) =>
	status in syncStatusText
		? syncStatusText[status as keyof typeof syncStatusText]
		: status

interface UsePositionSyncOptions {
	session: MutableRefObject<ReaderSession | null>
	generation: MutableRefObject<number>
}

export const usePositionSync = ({
	session,
	generation,
}: UsePositionSyncOptions) => {
	const [positionStatus, setPositionStatus] = useState('')
	const [remotePosition, setRemoteCFI] = useState<RemotePosition | undefined>()
	const [hasConflict, setHasConflict] = useState(false)
	const [choiceBusy, setChoiceBusy] = useState(false)
	const choiceInFlight = useRef(false)
	const positionQueue = useRef<Promise<void>>(Promise.resolve())
	const handleConflictPosition = useCallback(
		(value: RemotePosition | null | undefined) => {
			setHasConflict(value !== undefined)
			setRemoteCFI(value ?? undefined)
		},
		[],
	)

	const refreshPosition = useCallback<RefreshPosition>(
		(options) => {
			const run = async () => {
				if (choiceInFlight.current) return
				const { epub, bookId, id, signal, rememberResume } = options
				const result = await refreshPositionSession({
					bookId,
					epub,
					isCurrent: () =>
						!signal.aborted &&
						generation.current === id &&
						!choiceInFlight.current &&
						session.current?.kind === 'epub' &&
						session.current.epub === epub,
				})
				if (
					signal.aborted ||
					generation.current !== id ||
					choiceInFlight.current
				)
					return
				handleConflictPosition(result.conflict)
				if (result.remote) setRemoteCFI(result.remote)
				if (result.moved) rememberResume()
				if (!result.status) return
				setPositionStatus((previous) => {
					const restored = (
						[syncStatusText.moved, syncStatusText.kept] as string[]
					).includes(result.status)
					return previous ===
						'保存した位置を開けず、先頭から表示しています。' && !restored
						? previous
						: statusMessage(result.status)
				})
			}
			positionQueue.current = positionQueue.current.catch(() => {}).then(run)
			return positionQueue.current
		},
		[generation, handleConflictPosition, session],
	)

	const chooseRemote = () => {
		if (choiceInFlight.current) return
		const current = session.current
		const id = generation.current
		const candidate = remotePosition
		if (current?.kind !== 'epub' || !current.bookId || !candidate) return
		choiceInFlight.current = true
		setChoiceBusy(true)
		current.epub.markTouched()
		const checkpoint = current.epub.checkpoint()
		const bookId = current.bookId
		void (async () => {
			try {
				const local = await loadPosition(bookId)
				if (generation.current !== id || session.current !== current) return
				const restored = await current.epub.restore(
					candidate.cfi,
					false,
					checkpoint.epoch,
				)
				if (
					generation.current !== id ||
					session.current !== current ||
					!restored
				)
					return
				const chosen = local
					? await chooseRemotePosition(bookId, candidate, local.mutationId)
					: await adoptRemotePosition(bookId, candidate, undefined).then(
							(adopted) => (adopted ? candidate.cfi : undefined),
						)
				if (generation.current !== id || session.current !== current) return
				if (!chosen) {
					await rollbackPositionSession(
						{
							bookId,
							epub: current.epub,
							isCurrent: () =>
								generation.current === id && session.current === current,
						},
						checkpoint,
					)
					if (generation.current !== id || session.current !== current) return
					setPositionStatus(syncStatusText.conflict)
					return
				}
				setRemoteCFI(undefined)
				setHasConflict(false)
				current.rememberResume()
				setPositionStatus(syncStatusText.moved)
			} catch {
				if (generation.current === id && session.current === current) {
					await rollbackPositionSession(
						{
							bookId,
							epub: current.epub,
							isCurrent: () =>
								generation.current === id && session.current === current,
						},
						checkpoint,
					)
					if (generation.current === id && session.current === current)
						setPositionStatus('読書位置を保存できません。')
				}
			} finally {
				choiceInFlight.current = false
				setChoiceBusy(false)
			}
		})()
	}

	const chooseLocal = () => {
		if (choiceInFlight.current) return
		const current = session.current
		const id = generation.current
		if (current?.kind !== 'epub' || !current.bookId) return
		choiceInFlight.current = true
		setChoiceBusy(true)
		current.epub.markTouched()
		const bookId = current.bookId
		void (async () => {
			try {
				await chooseLocalPosition(bookId)
				if (generation.current !== id || session.current !== current) return
				const status = await syncPosition(bookId)
				if (generation.current !== id || session.current !== current) return
				const latest = await loadPosition(bookId)
				if (generation.current !== id || session.current !== current) return
				const conflicted = latest?.conflict !== undefined
				setHasConflict(conflicted)
				setRemoteCFI(latest?.conflict ?? undefined)
				setPositionStatus(syncStatusText[status])
			} catch {
				if (generation.current === id && session.current === current)
					setPositionStatus('読書位置を保存できません。')
			} finally {
				choiceInFlight.current = false
				setChoiceBusy(false)
			}
		})()
	}

	return {
		positionStatus,
		setPositionStatus,
		remotePosition,
		setRemoteCFI,
		hasConflict,
		choiceBusy,
		choiceInFlight,
		handleConflictPosition,
		refreshPosition,
		chooseRemote,
		chooseLocal,
	}
}
