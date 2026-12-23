import type { TocItem } from 'foliate-js/epub.js'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import {
	scheduleSeek,
	scheduleTurn,
} from '#components/reader/reader-navigation'
import type {
	ReaderArchive,
	ReaderRefs,
	ReaderSession,
	ReaderSetters,
} from '#components/reader/reader-session'
import { ReaderControls } from '#components/reader/ReaderControls'
import {
	ReaderLifecycle,
	useBindHost,
} from '#components/reader/ReaderLifecycle'
import { ReaderStage } from '#components/reader/ReaderStage'
import { usePositionSync } from '#components/reader/use-position-sync'
import { useReaderChrome } from '#components/reader/useReaderChrome'
import { downloadBookFile } from '#lib/library/book-file'
import type { CloudBook } from '#lib/library/types'
import { animatePage, type SwipeDirection } from '#lib/reader/motion'
import type { ReaderSettings } from '#lib/reader/preferences'

import styles from '#components/reader/Reader.module.css'

interface ReaderProps {
	file: File
	settings: ReaderSettings
	active: boolean
	onClose: () => void
	onSettings: () => void
	onNextFile: (file: File) => void
}

export const Reader = ({
	file,
	settings,
	active,
	onClose,
	onSettings,
	onNextFile,
}: ReaderProps) => {
	const host = useRef<HTMLDivElement>(null)
	const tocDialog = useRef<HTMLDialogElement>(null)
	const session = useRef<ReaderSession | null>(null)
	const generation = useRef(0)
	const queue = useRef<Promise<void>>(Promise.resolve())
	const leadRef = useRef(0)
	const columnsRef = useRef<1 | 2>(1)
	const animation = useRef<Animation | null>(null)
	const swipe = useRef<SwipeDirection | null>(null)
	const imageRequest = useRef(0)
	const activeRef = useRef(active)
	const firstPageSingleRef = useRef(settings.firstPageSingle)
	const zipBookId = useRef<string | undefined>(undefined)
	const zipFileName = useRef('')
	const statusReporter =
		useRef<ReaderRefs['statusReporter']['current']>(undefined)
	const [columns, setColumns] = useState<1 | 2>(1)
	const [archive, setArchive] = useState<ReaderArchive | null>(null)
	const [urls, setUrls] = useState<string[]>([])
	const [indices, setIndices] = useState<number[]>([])
	const [toc, setToc] = useState<TocItem[]>([])
	const [showToc, setShowToc] = useState(false)
	const [direction, setDirection] = useState<'ltr' | 'rtl'>('ltr')
	const [progress, setProgress] = useState(0)
	const [atEnd, setAtEnd] = useState(false)
	const [error, setError] = useState('')
	const [loading, setLoading] = useState(true)
	const [hasSession, setHasSession] = useState(false)
	const [nextBook, setNextBook] = useState<CloudBook | undefined>()
	const [nextBusy, setNextBusy] = useState(false)
	const [nextError, setNextError] = useState('')
	const [nextChecked, setNextChecked] = useState(false)
	const nextRequest = useRef<AbortController | null>(null)
	const pinned = loading || Boolean(error) || showToc
	const { chromeVisible, bindRoot } = useReaderChrome({
		active,
		pinned,
	})
	const bindHost = useBindHost(host, settings.spread, columnsRef, setColumns)
	const {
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
	} = usePositionSync({ session, generation })

	const refs = useMemo<ReaderRefs>(
		() => ({
			generation,
			session,
			queue,
			lead: leadRef,
			columns: columnsRef,
			animation,
			swipe,
			imageRequest,
			active: activeRef,
			firstPageSingle: firstPageSingleRef,
			bookId: zipBookId,
			fileName: zipFileName,
			statusReporter,
		}),
		[],
	)
	const setters = useMemo<ReaderSetters>(
		() => ({
			setIndices,
			setUrls,
			setProgress,
			setAtEnd,
			setError,
		}),
		[],
	)
	const turn = useCallback(
		(next: boolean, swipeDirection?: SwipeDirection) =>
			scheduleTurn(next, swipeDirection, refs, setters),
		[refs, setters],
	)
	const seek = useCallback(
		(fraction: number) => scheduleSeek(fraction, refs, setters),
		[refs, setters],
	)

	useLayoutEffect(() => {
		activeRef.current = active
		firstPageSingleRef.current = settings.firstPageSingle
	}, [active, settings.firstPageSingle])

	useLayoutEffect(() => {
		const element = tocDialog.current
		if (!element) return
		const shouldShowToc = active && showToc
		if (shouldShowToc && !element.open) element.showModal()
		if (!shouldShowToc && element.open) element.close()
	}, [active, showToc])

	useLayoutEffect(() => {
		const direction = swipe.current
		swipe.current = null
		if (direction && activeRef.current)
			animatePage(
				host.current?.querySelector(`.${styles.imagePair}`) ?? null,
				direction,
				animation,
			)
	}, [urls])

	const goTo = (href: string) => {
		setShowToc(false)
		const current = session.current
		if (current?.kind === 'epub') void current.epub.goTo(href)
	}

	const openNext = async () => {
		if (nextBusy || !nextBook) return
		nextRequest.current?.abort()
		const controller = new AbortController()
		nextRequest.current = controller
		setNextBusy(true)
		setNextError('')
		try {
			const file = await downloadBookFile(nextBook, controller.signal)
			if (controller.signal.aborted) return
			onNextFile(file)
		} catch {
			if (controller.signal.aborted) return
			setNextError(
				'次の巻を開けませんでした。通信状況を確認して、もう一度お試しください。',
			)
		} finally {
			if (nextRequest.current === controller) {
				nextRequest.current = null
				setNextBusy(false)
			}
		}
	}

	const currentIndex = indices[0] ?? 0
	const count = archive?.names.length ?? 0
	const title = file.name.replace(/\.(epub|zip)$/i, '')
	const padding = `${settings.marginTop}px ${settings.marginRight}px ${settings.marginBottom}px ${settings.marginLeft}px`
	return (
		<section className={styles.reader} aria-label="読書画面" ref={bindRoot}>
			<h1 className={styles.srOnly}>{file.name}</h1>
			<ReaderLifecycle
				file={file}
				settings={settings}
				active={active}
				columns={columns}
				loading={loading}
				archive={archive}
				atEnd={atEnd}
				host={host}
				refs={refs}
				setters={setters}
				setArchive={setArchive}
				setToc={setToc}
				setUrls={setUrls}
				setShowToc={setShowToc}
				setLoading={setLoading}
				setDirection={setDirection}
				setHasSession={setHasSession}
				setPositionStatus={setPositionStatus}
				setRemoteCFI={setRemoteCFI}
				setConflictPosition={handleConflictPosition}
				refreshPosition={refreshPosition}
				turn={turn}
				choiceInFlight={choiceInFlight}
				nextRequest={nextRequest}
				setNextBook={setNextBook}
				setNextBusy={setNextBusy}
				setNextError={setNextError}
				setNextChecked={setNextChecked}
			>
				<ReaderControls
					onClose={onClose}
					onSettings={onSettings}
					toc={toc}
					showToc={showToc}
					toggleToc={() => setShowToc(!showToc)}
					goTo={goTo}
					loading={loading}
					atEnd={atEnd}
					hasSession={hasSession}
					error={error}
					count={count}
					currentIndex={currentIndex}
					indices={indices}
					progress={progress}
					direction={direction}
					onSeek={seek}
					onStep={turn}
					chromeVisible={chromeVisible}
					title={title}
					positionStatus={positionStatus}
					remoteAvailable={Boolean(remotePosition)}
					useRemote={chooseRemote}
					busy={choiceBusy}
					conflict={hasConflict}
					useLocal={chooseLocal}
					dialog={tocDialog}
					closeToc={() => setShowToc(false)}
				>
					<ReaderStage
						archive={archive}
						indices={indices}
						urls={urls}
						host={bindHost}
						padding={padding}
						gutter={settings.gutter}
						count={count}
						loading={loading}
						error={error}
						setError={setError}
						atEnd={atEnd}
						nextBook={nextBook}
						nextBusy={nextBusy}
						nextError={nextError}
						onNextBook={() => void openNext()}
						nextChecked={nextChecked}
						onClose={onClose}
						cover={
							settings.firstPageSingle && columns === 2 && currentIndex === 0
						}
					/>
				</ReaderControls>
			</ReaderLifecycle>
		</section>
	)
}
