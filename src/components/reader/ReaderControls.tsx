import type { TocItem } from 'foliate-js/epub.js'
import type { ReactNode, RefObject } from 'react'

import { Icon } from '#components/reader/Icon'
import { ReaderProgress } from '#components/reader/ReaderProgress'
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

interface PositionStatusProps {
	positionStatus: string
	remoteAvailable: boolean
	useRemote: () => void
	busy: boolean
	conflict: boolean
	useLocal: () => void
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
			{presentation && (
				<>
					<Icon name={presentation} />
					<span className={styles.srOnly}>{positionStatus}</span>
				</>
			)}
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

interface ReaderControlsProps {
	onClose: () => void
	onSettings: () => void
	toc: TocItem[]
	showToc: boolean
	toggleToc: () => void
	goTo: (href: string) => void
	loading: boolean
	atStart: boolean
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
	atStart,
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
					disabled={!hasSession}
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
				<div className={styles.tocJumpBar} dir={direction}>
					<button
						aria-label="表紙"
						title="表紙"
						disabled={atStart}
						onClick={() => {
							closeToc()
							onSeek(0)
						}}
					>
						<Icon name="skip-back" />
					</button>
					<button
						aria-label="最後に進む"
						title="最後に進む"
						disabled={atEnd}
						onClick={() => {
							closeToc()
							onSeek(1)
						}}
					>
						<Icon name="skip-forward" />
					</button>
				</div>
				<Toc items={toc} goTo={goTo} />
			</nav>
		</dialog>
	</>
)
