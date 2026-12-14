import type { TocItem } from 'foliate-js/epub.js'
import type { Dispatch, ReactNode, Ref, RefObject, SetStateAction } from 'react'

import { Icon } from '#components/reader/Icon'
import type { ReaderArchive } from '#components/reader/reader-session'
import { ReaderProgress } from '#components/reader/ReaderProgress'
import type { CloudBook } from '#lib/library/types'
import { syncPresentation, syncStatusText } from '#lib/reader/sync-presentation'

import styles from '#components/reader/Reader.module.css'

interface TocProps {
	items: TocItem[]
	goTo: (href: string) => void
}

const Toc = ({ items, goTo }: TocProps) => (
	<>
		{items.map((item, index) => (
			<div key={`${item.href}-${index}`}>
				<button onClick={() => goTo(item.href)}>{item.label}</button>
				{item.subitems?.length ? (
					<div className={styles.subToc}>
						<Toc items={item.subitems} goTo={goTo} />
					</div>
				) : null}
			</div>
		))}
	</>
)

interface NextBookCardProps {
	nextBook: CloudBook
	busy: boolean
	error: string
	onOpen: () => void
}

const NextBookCard = ({ nextBook, busy, error, onOpen }: NextBookCardProps) => (
	<section
		className={styles.finishCard}
		aria-labelledby="reader-next-book-heading"
	>
		<p id="reader-next-book-heading">次の巻</p>
		<p className={styles.finishCardTitle}>
			{nextBook.name.replace(/\.(epub|zip)$/i, '')}
		</p>
		{error && <p role="alert">{error}</p>}
		<button disabled={busy} onClick={onOpen}>
			{busy ? '開いています…' : '次の巻を読む'}
		</button>
	</section>
)

interface FinishOverlayProps {
	atEnd: boolean
	nextBook: CloudBook | undefined
	nextBusy: boolean
	nextError: string
	onNextBook: () => void
	nextChecked: boolean
	onClose: () => void
}

// 最終ページの overlay 選択。次巻があれば次巻カード、
// 照会済みで次巻がなければおわりカードを出す。
const FinishOverlay = ({
	atEnd,
	nextBook,
	nextBusy,
	nextError,
	onNextBook,
	nextChecked,
	onClose,
}: FinishOverlayProps) => {
	if (!atEnd) return null
	if (nextBook)
		return (
			<NextBookCard
				nextBook={nextBook}
				busy={nextBusy}
				error={nextError}
				onOpen={onNextBook}
			/>
		)
	if (!nextChecked) return null
	return (
		<section
			className={styles.finishCard}
			aria-labelledby="reader-finish-heading"
		>
			<p id="reader-finish-heading" className={styles.finishCardTitle}>
				おわり
			</p>
			<button onClick={onClose}>閉じる</button>
		</section>
	)
}

export interface ReaderStageProps {
	archive: ReaderArchive | null
	indices: number[]
	urls: string[]
	host: Ref<HTMLDivElement>
	padding: string
	gutter: number
	count: number
	loading: boolean
	error: string
	setError: Dispatch<SetStateAction<string>>
	cover: boolean
	atEnd: boolean
	nextBook: CloudBook | undefined
	nextBusy: boolean
	nextError: string
	onNextBook: () => void
	nextChecked: boolean
	onClose: () => void
}

export const ReaderStage = ({
	archive,
	indices,
	urls,
	host,
	padding,
	gutter,
	count,
	loading,
	error,
	setError,
	cover,
	atEnd,
	nextBook,
	nextBusy,
	nextError,
	onNextBook,
	nextChecked,
	onClose,
}: ReaderStageProps) => (
	<main
		className={styles.pages}
		aria-label="読書ページ"
		ref={host}
		style={{ padding }}
	>
		{archive && (
			<div
				className={styles.imagePair}
				style={{
					gap: gutter,
					width: cover ? `calc((100% - ${gutter}px) / 2)` : undefined,
				}}
			>
				{urls.map((url, index) => (
					<img
						key={indices[index]}
						className={styles.pageImage}
						src={url}
						alt={`画像 ${indices[index] + 1} / ${count}`}
						onError={() => setError('画像を読み込めませんでした。')}
					/>
				))}
			</div>
		)}
		{loading && <output className={styles.message}>本を開いています…</output>}
		{error && (
			<p className={styles.error} role="alert">
				{error}
			</p>
		)}
		<FinishOverlay
			atEnd={atEnd}
			nextBook={nextBook}
			nextBusy={nextBusy}
			nextError={nextError}
			onNextBook={onNextBook}
			nextChecked={nextChecked}
			onClose={onClose}
		/>
	</main>
)

interface PositionStatusProps {
	positionStatus: string
	remoteAvailable: boolean
	useRemote: () => void
	busy: boolean
	conflict: boolean
	useLocal: () => void
}

const PositionStatusVisual = ({ status }: { status: string }) => {
	const presentation = syncPresentation(status)
	if (presentation === null) return null
	if (presentation === 'spinner')
		return (
			<>
				<span className={styles.syncSpinner} aria-hidden="true" />
				<span className={styles.srOnly}>{status}</span>
			</>
		)
	return (
		<>
			<Icon name={presentation} />
			<span className={styles.srOnly}>{status}</span>
		</>
	)
}

const PositionStatus = ({
	positionStatus,
	remoteAvailable,
	useRemote,
	busy,
	conflict,
	useLocal,
}: PositionStatusProps) => {
	const presentation = syncPresentation(positionStatus)
	return presentation !== null || conflict || remoteAvailable ? (
		<output className={styles.positionStatus}>
			<PositionStatusVisual status={positionStatus} />
			{conflict ? (
				<>
					<span aria-hidden="true">{syncStatusText.conflict}</span>
					<button disabled={busy} onClick={useLocal}>
						この端末の位置を使う
					</button>
					{remoteAvailable && (
						<button disabled={busy} onClick={useRemote}>
							別端末の位置を使う
						</button>
					)}
				</>
			) : remoteAvailable ? (
				<button disabled={busy} onClick={useRemote}>
					別端末の位置に移動
				</button>
			) : null}
		</output>
	) : null
}

export interface ReaderControlsProps {
	onClose: () => void
	onSettings: () => void
	toc: TocItem[]
	showToc: boolean
	toggleToc: () => void
	goTo: (href: string) => void
	loading: boolean
	atEnd: boolean
	hasSession: boolean
	error: string
	count: number
	currentIndex: number
	indices: number[]
	progress: number
	direction: 'ltr' | 'rtl'
	onSeek: (fraction: number) => void
	onStep: (next: boolean) => void
	chromeVisible: boolean
	title: string
	dialog: RefObject<HTMLDialogElement | null>
	closeToc: () => void
	children: ReactNode
	positionStatus: string
	remoteAvailable: boolean
	useRemote: () => void
	busy: boolean
	conflict: boolean
	useLocal: () => void
}

export const ReaderControls = ({
	title,
	dialog,
	closeToc,
	children,
	positionStatus,
	remoteAvailable,
	useRemote,
	busy,
	conflict,
	useLocal,
	onClose,
	onSettings,
	toc,
	showToc,
	toggleToc,
	goTo,
	loading,
	atEnd,
	hasSession,
	error,
	count,
	currentIndex,
	indices,
	progress,
	direction,
	onSeek,
	onStep,
	chromeVisible,
}: ReaderControlsProps) => (
	<>
		<header
			className={`${styles.toolbar} ${chromeVisible ? '' : styles.hidden}`}
		>
			<button aria-label="本を閉じる" title="本を閉じる" onClick={onClose}>
				<Icon name="close" />
			</button>
			{/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- the title is a keyboard-scrollable region for very long names; the header buttons remain the only controls. */}
			<section
				className={styles.bookTitle}
				aria-label={title}
				tabIndex={0}
				onKeyDownCapture={(event) => {
					const { scrollHeight, clientHeight } = event.currentTarget
					if (scrollHeight <= clientHeight) return
					if (['PageDown', 'PageUp', ' '].includes(event.key))
						event.stopPropagation()
				}}
			>
				<span title={title}>{title}</span>
			</section>
			{/* oxlint-enable jsx-a11y/no-noninteractive-tabindex */}
			<div className={styles.toolbarActions}>
				<button
					aria-label="目次"
					title="目次"
					aria-haspopup="dialog"
					aria-expanded={showToc}
					aria-controls="reader-toc-dialog"
					disabled={toc.length === 0}
					onClick={toggleToc}
				>
					<Icon name="toc" />
				</button>
				<button aria-label="設定" title="設定" onClick={onSettings}>
					<Icon name="settings" />
				</button>
			</div>
		</header>
		{children}
		<footer
			className={`${styles.footer} ${chromeVisible ? '' : styles.hidden}`}
			dir={direction}
		>
			<PositionStatus
				positionStatus={positionStatus}
				remoteAvailable={remoteAvailable}
				useRemote={useRemote}
				busy={busy}
				conflict={conflict}
				useLocal={useLocal}
			/>
			<ReaderProgress
				count={count}
				currentIndex={currentIndex}
				indices={indices}
				progress={progress}
				atEnd={atEnd}
				loading={loading}
				unavailable={Boolean(error) && !hasSession}
				direction={direction}
				onSeek={onSeek}
				onStep={onStep}
			/>
		</footer>
		{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- native dialog backdrop clicks dismiss; Escape and the close button provide keyboard dismissal. */}
		<dialog
			ref={dialog}
			id="reader-toc-dialog"
			className={styles.tocDialog}
			tabIndex={-1}
			aria-labelledby="reader-toc-heading"
			onCancel={(event) => {
				event.preventDefault()
				closeToc()
			}}
			onClose={closeToc}
			onKeyDownCapture={(event) => event.stopPropagation()}
			onClick={(event) => {
				const rect = event.currentTarget.getBoundingClientRect()
				if (
					event.target === event.currentTarget &&
					(event.clientX < rect.left ||
						event.clientX > rect.right ||
						event.clientY < rect.top ||
						event.clientY > rect.bottom)
				)
					closeToc()
			}}
		>
			<div className={styles.tocHeading}>
				<h2 id="reader-toc-heading">目次</h2>
				<button aria-label="目次を閉じる" onClick={closeToc}>
					閉じる
				</button>
			</div>
			<nav aria-label="目次">
				<Toc items={toc} goTo={goTo} />
			</nav>
		</dialog>
	</>
)
