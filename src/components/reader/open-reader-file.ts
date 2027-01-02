import type { TocItem } from 'foliate-js/epub.js'
import type { Dispatch, SetStateAction } from 'react'

import { updateZip } from '#components/reader/reader-navigation'
import type {
	ReaderArchive,
	ReaderRefs,
	ReaderSetters,
	RefreshPosition,
} from '#components/reader/reader-session'
import { unsupportedBookFileMessage } from '#lib/library/file-name'
import { openImageArchive } from '#lib/reader/archive'
import { openEpub } from '#lib/reader/epub'
import {
	loadEpubCfiBackup,
	saveEpubCfiBackup,
	selectInitialCfi,
} from '#lib/reader/epub-cfi-backup'
import { writeLastSession } from '#lib/reader/last-session'
import {
	hashBook,
	loadPosition,
	savePosition,
	syncPosition,
} from '#lib/reader/positions'
import type { RemotePosition } from '#lib/reader/positions'
import type { ReaderSettings } from '#lib/reader/preferences'
import { createStatusReporter } from '#lib/reader/status-reporter'
import { syncStatusText } from '#lib/reader/sync-presentation'
import { loadZipLead } from '#lib/reader/zip-position'

export interface OpenReaderFileOptions {
	file: File
	id: number
	active: boolean
	settings: ReaderSettings
	host: HTMLElement
	signal: AbortSignal
	refs: ReaderRefs
	setters: ReaderSetters
	setArchive: Dispatch<SetStateAction<ReaderArchive | null>>
	setToc: Dispatch<SetStateAction<TocItem[]>>
	setDirection: Dispatch<SetStateAction<'ltr' | 'rtl'>>
	setFixedLayout: Dispatch<SetStateAction<boolean>>
	setHasSession: Dispatch<SetStateAction<boolean>>
	setPositionStatus: Dispatch<SetStateAction<string>>
	setRemoteCFI: Dispatch<SetStateAction<RemotePosition | undefined>>
	setConflictPosition: (value: RemotePosition | null | undefined) => void
	refreshPosition: RefreshPosition
}

const loadInitialPosition = async ({
	file,
	id,
	signal,
	refs,
	setPositionStatus,
}: Pick<
	OpenReaderFileOptions,
	'file' | 'id' | 'signal' | 'refs' | 'setPositionStatus'
>) => {
	let bookId: string | undefined
	let initialCFI: string | undefined
	try {
		bookId = await hashBook(file)
		initialCFI = (await loadPosition(bookId))?.cfi
	} catch {
		if (!signal.aborted && refs.generation.current === id)
			setPositionStatus('端末内の読書位置を利用できません。')
	}
	const backup = bookId ? loadEpubCfiBackup(bookId) : undefined
	return { bookId, initialCFI: selectInitialCfi(initialCFI, backup) }
}

const zipResume = async (file: File, archive: ReaderArchive) => {
	try {
		const bookId = await hashBook(file)
		return { bookId, lead: loadZipLead(bookId, archive.names.length) ?? 0 }
	} catch {
		return { bookId: undefined, lead: 0 }
	}
}

const openEpubFile = async ({
	file,
	id,
	active,
	settings,
	host,
	signal,
	refs,
	setters,
	setToc,
	setDirection,
	setFixedLayout,
	setHasSession,
	setPositionStatus,
	setConflictPosition,
	refreshPosition,
}: OpenReaderFileOptions) => {
	const { bookId, initialCFI } = await loadInitialPosition({
		file,
		id,
		signal,
		refs,
		setPositionStatus,
	})
	if (signal.aborted) return
	if (bookId) refs.statusReporter.current = createStatusReporter(bookId)
	let latestAtEnd = false
	let latestProgress: number | undefined
	const rememberResume = () => {
		if (!bookId || signal.aborted || refs.generation.current !== id) return
		writeLastSession({
			bookId,
			name: file.name,
			format: 'epub',
			atEnd: latestAtEnd,
			progress: latestProgress,
		})
	}
	const epub = await openEpub({
		initialCFI,
		onConfirmedPosition: (cfi, atEnd) => {
			if (!bookId || signal.aborted || refs.generation.current !== id) return
			refs.statusReporter.current?.report(atEnd)
			setPositionStatus(syncStatusText.saving)
			// Synchronous writes go first so a tab kill during IndexedDB still keeps the CFI.
			saveEpubCfiBackup(bookId, cfi)
			writeLastSession({
				bookId,
				name: file.name,
				format: 'epub',
				atEnd,
				progress: latestProgress,
			})
			void savePosition(bookId, cfi)
				.then(async () => {
					if (signal.aborted || refs.generation.current !== id) return
					setPositionStatus(syncStatusText.syncing)
					const status = await syncPosition(bookId!)
					if (signal.aborted || refs.generation.current !== id) return
					const saved = await loadPosition(bookId!)
					if (signal.aborted || refs.generation.current !== id) return
					if (saved?.conflict !== undefined) setConflictPosition(saved.conflict)
					if (status === 'auth') {
						setPositionStatus(syncStatusText.auth)
						return
					}
					if (saved?.conflict !== undefined || status === 'conflict') {
						setPositionStatus(syncStatusText.conflict)
						return
					}
					setPositionStatus(
						saved?.pending || status === 'pending'
							? syncStatusText.pending
							: syncStatusText.saved,
					)
				})
				.catch(() => {
					if (!signal.aborted && refs.generation.current === id)
						setPositionStatus('読書位置を保存できません。')
				})
		},
		file,
		host,
		settings,
		columns: refs.columns.current,
		active,
		signal,
		onLocation: (location) => {
			if (signal.aborted || refs.generation.current !== id) return
			latestAtEnd = location.atEnd
			latestProgress = Math.round(location.progress)
			setters.setProgress(latestProgress)
			setters.setAtStart(location.atStart)
			setters.setAtEnd(location.atEnd)
		},
		onError: (cause) => {
			if (!signal.aborted && refs.generation.current === id)
				setters.setError(cause.message)
		},
	})
	if (signal.aborted) {
		await epub.close()
		return
	}
	rememberResume()
	refs.session.current = { kind: 'epub', epub, bookId, rememberResume }
	setHasSession(true)
	setDirection(epub.dir)
	setFixedLayout(epub.fixed)
	setToc(epub.toc)
	if (epub.initialRestoreFailed)
		setPositionStatus('保存した位置を開けず、先頭から表示しています。')
	if (bookId) void refreshPosition({ epub, bookId, id, signal, rememberResume })
}

export const openReaderFile = async (options: OpenReaderFileOptions) => {
	const { file, id, signal, refs, setters, setArchive, setHasSession } = options
	if (file.name.toLowerCase().endsWith('.zip')) {
		const archive = await openImageArchive(file)
		const resume = await zipResume(file, archive)
		if (signal.aborted) {
			await archive.close()
			return
		}
		refs.bookId.current = resume.bookId
		refs.fileName.current = file.name
		if (resume.bookId)
			refs.statusReporter.current = createStatusReporter(resume.bookId)
		// Publish the restored lead before setArchive triggers effects: a scheduled update reads refs.lead.current, so leaving 0 would repaint and re-save page one over the resume position.
		refs.lead.current = resume.lead
		refs.session.current = { kind: 'zip', archive }
		setHasSession(true)
		options.setFixedLayout(true)
		setArchive(archive)
		await updateZip(archive, resume.lead, id, refs, setters)
		return
	}
	if (file.name.toLowerCase().endsWith('.epub')) return openEpubFile(options)
	throw new Error(unsupportedBookFileMessage)
}
