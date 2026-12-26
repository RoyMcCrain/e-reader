import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import type { openImageArchive } from '#lib/reader/archive'
import type { EpubSession } from '#lib/reader/epub-types'
import type { SwipeDirection } from '#lib/reader/motion'
import type { createStatusReporter } from '#lib/reader/status-reporter'

export type ReaderArchive = Awaited<ReturnType<typeof openImageArchive>>
export type ReaderSession =
	| { kind: 'zip'; archive: ReaderArchive }
	| {
			kind: 'epub'
			epub: EpubSession
			bookId?: string
			rememberResume: () => void
	  }

export interface ReaderRefs {
	generation: MutableRefObject<number>
	session: MutableRefObject<ReaderSession | null>
	queue: MutableRefObject<Promise<void>>
	lead: MutableRefObject<number>
	columns: MutableRefObject<1 | 2>
	animation: MutableRefObject<Animation | null>
	swipe: MutableRefObject<SwipeDirection | null>
	imageRequest: MutableRefObject<number>
	active: MutableRefObject<boolean>
	firstPageSingle: MutableRefObject<boolean>
	bookId: MutableRefObject<string | undefined>
	fileName: MutableRefObject<string>
	statusReporter: MutableRefObject<
		ReturnType<typeof createStatusReporter> | undefined
	>
}

export interface ReaderSetters {
	setIndices: Dispatch<SetStateAction<number[]>>
	setUrls: Dispatch<SetStateAction<string[]>>
	setProgress: Dispatch<SetStateAction<number>>
	setAtStart: Dispatch<SetStateAction<boolean>>
	setAtEnd: Dispatch<SetStateAction<boolean>>
	setError: Dispatch<SetStateAction<string>>
}

export type RefreshPosition = (options: {
	epub: EpubSession
	bookId: string
	id: number
	signal: AbortSignal
	rememberResume: () => void
}) => Promise<void>

export const messageFor = (cause: unknown) =>
	cause instanceof Error ? cause.message : 'ファイルを開けませんでした。'
