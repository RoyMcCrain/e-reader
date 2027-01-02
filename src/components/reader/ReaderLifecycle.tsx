import {
	Component,
	useCallback,
	type Dispatch,
	type MutableRefObject,
	type ReactNode,
	type RefObject,
	type SetStateAction,
} from 'react'

import {
	openReaderFile,
	type OpenReaderFileOptions,
} from '#components/reader/open-reader-file'
import { scheduleZipUpdate } from '#components/reader/reader-navigation'
import {
	messageFor,
	type ReaderArchive,
	type ReaderRefs,
	type ReaderSetters,
} from '#components/reader/reader-session'
import { readCatalog } from '#lib/library/catalog'
import { findNextBook } from '#lib/library/next-book'
import type { CloudBook } from '#lib/library/types'
import { startTiming } from '#lib/performance'
import { bindHostInput } from '#lib/reader/input'
import { columnsForWidth } from '#lib/reader/layout'
import { animatePage, type SwipeDirection } from '#lib/reader/motion'
import type { ReaderSettings } from '#lib/reader/preferences'

import styles from '#components/reader/Reader.module.css'

export const useBindHost = (
	hostRef: MutableRefObject<HTMLDivElement | null>,
	spread: ReaderSettings['spread'],
	columnsRef: MutableRefObject<1 | 2>,
	setColumns: Dispatch<SetStateAction<1 | 2>>,
) =>
	useCallback(
		(node: HTMLDivElement | null) => {
			if (!node) return
			hostRef.current = node
			const observe = (width: number) => {
				const count = columnsForWidth(spread, width)
				columnsRef.current = count
				setColumns(count)
			}
			const observer = new ResizeObserver(([entry]) =>
				observe(entry.contentRect.width),
			)
			observer.observe(node)
			const computed = getComputedStyle(node)
			observe(
				node.clientWidth -
					Number.parseFloat(computed.paddingLeft) -
					Number.parseFloat(computed.paddingRight),
			)
			return () => {
				observer.disconnect()
				hostRef.current = null
			}
		},
		[hostRef, spread, columnsRef, setColumns],
	)

interface ReaderLifecycleProps {
	file: File
	settings: ReaderSettings
	active: boolean
	showToc: boolean
	urls: string[]
	tocDialog: RefObject<HTMLDialogElement | null>
	columns: 1 | 2
	loading: boolean
	archive: ReaderArchive | null
	atEnd: boolean
	host: RefObject<HTMLDivElement | null>
	refs: ReaderRefs
	setters: ReaderSetters
	setArchive: OpenReaderFileOptions['setArchive']
	setToc: OpenReaderFileOptions['setToc']
	setUrls: Dispatch<SetStateAction<string[]>>
	setShowToc: Dispatch<SetStateAction<boolean>>
	setLoading: Dispatch<SetStateAction<boolean>>
	setDirection: OpenReaderFileOptions['setDirection']
	setFixedLayout: OpenReaderFileOptions['setFixedLayout']
	setHasSession: OpenReaderFileOptions['setHasSession']
	setPositionStatus: OpenReaderFileOptions['setPositionStatus']
	setRemoteCFI: OpenReaderFileOptions['setRemoteCFI']
	setConflictPosition: OpenReaderFileOptions['setConflictPosition']
	refreshPosition: OpenReaderFileOptions['refreshPosition']
	turn: (next: boolean, swipeDirection?: SwipeDirection) => void
	choiceInFlight: MutableRefObject<boolean>
	nextRequest: MutableRefObject<AbortController | null>
	setNextBook: Dispatch<SetStateAction<CloudBook | undefined>>
	setNextBusy: Dispatch<SetStateAction<boolean>>
	setNextError: Dispatch<SetStateAction<string>>
	setNextChecked: Dispatch<SetStateAction<boolean>>
	children: ReactNode
}

const configKeys = ['settings', 'columns', 'loading', 'archive'] as const
const activeKeys = ['active', 'loading', 'turn'] as const
const refKeys = ['active', 'settings'] as const
const tocKeys = ['active', 'showToc'] as const

// Owns the imperative reader session for one mounted reader. Mount opens the
// file, update pushes settings/columns/active/loading into it without reopening,
// and unmount or a file change closes it and aborts pending work.
export class ReaderLifecycle extends Component<ReaderLifecycleProps> {
	private openController: AbortController | null = null
	private lookup: AbortController | null = null
	private unbindInput: (() => void) | undefined = undefined

	componentDidMount() {
		window.addEventListener('online', this.retry)
		document.addEventListener('visibilitychange', this.retry)
		this.openFile()
		this.syncRefs()
		this.syncToc()
	}

	componentDidUpdate(previous: ReaderLifecycleProps) {
		if (this.props.file !== previous.file) this.replaceFile()
		else if (this.props.atEnd !== previous.atEnd) this.syncNext()
		if (this.changed(previous, configKeys)) this.configure()
		if (this.changed(previous, activeKeys)) this.activate()
		// Same order the reader's layout effects used to run in: refs, TOC, then swipe.
		if (this.changed(previous, refKeys)) this.syncRefs()
		if (this.changed(previous, tocKeys)) this.syncToc()
		if (this.props.urls !== previous.urls) this.animateSwipe()
	}

	componentWillUnmount() {
		window.removeEventListener('online', this.retry)
		document.removeEventListener('visibilitychange', this.retry)
		this.closeFile()
		this.stopNext()
		this.unbindInput?.()
		this.unbindInput = undefined
	}

	render() {
		return this.props.children
	}

	private syncRefs() {
		const { active, settings, refs } = this.props
		refs.active.current = active
		refs.firstPageSingle.current = settings.firstPageSingle
	}

	private syncToc() {
		const element = this.props.tocDialog.current
		if (!element) return
		const shouldShowToc = this.props.active && this.props.showToc
		if (shouldShowToc && !element.open) element.showModal()
		if (!shouldShowToc && element.open) element.close()
	}

	private animateSwipe() {
		const { refs, host } = this.props
		const direction = refs.swipe.current
		refs.swipe.current = null
		if (direction && refs.active.current)
			animatePage(
				host.current?.querySelector(`.${styles.imagePair}`) ?? null,
				direction,
				refs.animation,
			)
	}

	private changed(
		previous: ReaderLifecycleProps,
		keys: readonly (keyof ReaderLifecycleProps)[],
	) {
		return keys.some((key) => this.props[key] !== previous[key])
	}

	private replaceFile() {
		this.closeFile()
		this.openFile()
		this.syncNext()
	}

	private retry = () => {
		const { refs, choiceInFlight, refreshPosition } = this.props
		const current = refs.session.current
		if (
			current?.kind !== 'epub' ||
			!current.bookId ||
			document.visibilityState === 'hidden' ||
			choiceInFlight.current
		)
			return
		void refreshPosition({
			epub: current.epub,
			bookId: current.bookId,
			id: refs.generation.current,
			signal: new AbortController().signal,
			rememberResume: current.rememberResume,
		})
	}

	private openFile() {
		const {
			file,
			active,
			settings,
			host,
			refs,
			setters,
			setArchive,
			setToc,
			setUrls,
			setShowToc,
			setLoading,
			setDirection,
			setFixedLayout,
			setHasSession,
			setPositionStatus,
			setRemoteCFI,
			setConflictPosition,
			refreshPosition,
		} = this.props
		const controller = new AbortController()
		this.openController = controller
		const generationRef = refs.generation
		const id = ++generationRef.current
		const hostNode = host.current
		if (!hostNode) return
		setLoading(true)
		const done = startTiming('reader.open')
		setters.setError('')
		setters.setProgress(0)
		setters.setAtStart(true)
		setters.setAtEnd(false)
		setArchive(null)
		setUrls([])
		setters.setIndices([])
		setToc([])
		setDirection('ltr')
		setFixedLayout(false)
		setHasSession(false)
		setPositionStatus('')
		setRemoteCFI(undefined)
		setConflictPosition(undefined)
		setShowToc(false)
		refs.lead.current = 0
		void openReaderFile({
			file,
			id,
			active,
			settings,
			host: hostNode,
			signal: controller.signal,
			refs,
			setters,
			setArchive,
			setToc,
			setDirection,
			setFixedLayout,
			setHasSession,
			setPositionStatus,
			setRemoteCFI,
			setConflictPosition,
			refreshPosition,
		})
			.then(() => {
				if (!controller.signal.aborted && generationRef.current === id) {
					done()
					setLoading(false)
				}
			})
			.catch((cause) => {
				if (generationRef.current !== id || controller.signal.aborted) return
				setters.setError(messageFor(cause))
				setLoading(false)
			})
	}

	private closeFile() {
		const { refs } = this.props
		this.openController?.abort()
		this.openController = null
		refs.generation.current++
		refs.bookId.current = undefined
		refs.fileName.current = ''
		refs.statusReporter.current = undefined
		refs.animation.current?.cancel()
		refs.animation.current = null
		refs.swipe.current = null
		const previous = refs.session.current
		refs.session.current = null
		if (previous?.kind === 'zip') void previous.archive.close()
		if (previous?.kind === 'epub') void previous.epub.close()
	}

	private configure() {
		const { refs, setters, settings, columns, archive } = this.props
		const current = refs.session.current
		if (current?.kind === 'epub') void current.epub.configure(settings, columns)
		if (current?.kind === 'zip' && archive) scheduleZipUpdate(refs, setters)
	}

	private activate() {
		const { refs, active } = this.props
		this.unbindInput?.()
		this.unbindInput = undefined
		const current = refs.session.current
		if (current?.kind === 'epub') current.epub.setActive(active)
		if (active) this.bindZipInput()
		else this.pause()
	}

	private pause() {
		const { refs } = this.props
		refs.animation.current?.cancel()
		refs.animation.current = null
		refs.swipe.current = null
	}

	private bindZipInput() {
		const { refs, setters, host, turn } = this.props
		if (!host.current || refs.session.current?.kind !== 'zip') return
		scheduleZipUpdate(refs, setters)
		this.unbindInput = bindHostInput(host.current, 'ltr', turn)
	}

	private syncNext() {
		this.stopNext()
		const {
			atEnd,
			file,
			setNextBook,
			setNextBusy,
			setNextError,
			setNextChecked,
		} = this.props
		setNextBusy(false)
		setNextBook(undefined)
		setNextError('')
		setNextChecked(false)
		if (!atEnd) return
		const controller = new AbortController()
		this.lookup = controller
		void this.lookupNext(controller.signal, file.name)
	}

	private stopNext() {
		const { nextRequest } = this.props
		this.lookup?.abort()
		this.lookup = null
		nextRequest.current?.abort()
		nextRequest.current = null
	}

	private async lookupNext(signal: AbortSignal, name: string) {
		const { setNextBook, setNextChecked } = this.props
		try {
			const result = await readCatalog(signal)
			if (!result.ok) throw new Error('library unavailable')
			if (signal.aborted) return
			setNextBook(findNextBook(result.books, name))
			setNextChecked(true)
		} catch {
			if (signal.aborted) return
			setNextBook(undefined)
			setNextChecked(true)
		}
	}
}
