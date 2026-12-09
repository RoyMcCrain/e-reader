import { useHydrated } from '@tanstack/react-router'
import { useCallback, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { coverPalette } from '#components/library/Bookshelf'
import { readCatalog } from '#lib/library/catalog'
import type { CloudBook } from '#lib/library/types'
import { readLastSession, type LastSession } from '#lib/reader/last-session'
import { hashBook } from '#lib/reader/positions'

import styles from '#components/library/LastSessionResume.module.css'

interface LastSessionResumeProps {
	onOpen: (file: File) => void
}

interface ResumeBannerProps {
	session: LastSession
	hasCover: boolean
	action: ReactNode
	error: string
}

const resumeCollapsedStorageKey = 'shiori.reader.resume-collapsed.v1'

const readResumeCollapsed = () => {
	try {
		return globalThis.localStorage?.getItem(resumeCollapsedStorageKey) === '1'
	} catch {
		return false
	}
}

const mimeFor = (format: LastSession['format']) =>
	format === 'epub' ? 'application/epub+zip' : 'application/zip'

const stripExtension = (name: string) => name.replace(/\.(epub|zip)$/i, '')

const findCloudBook = async (
	bookId: string,
	signal: AbortSignal,
): Promise<CloudBook | undefined> => {
	const result = await readCatalog(signal).catch(() => undefined)
	if (!result?.ok) return undefined
	return result.books.find((book) => book.id === bookId)
}

const downloadBook = async (book: CloudBook, format: LastSession['format']) => {
	const response = await fetch(`/api/books/${encodeURIComponent(book.id)}`, {
		credentials: 'same-origin',
	})
	const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
	const type = mimeFor(format)
	if (!response.ok || !contentType.includes(type)) {
		await response.body?.cancel()
		throw new Error('download')
	}
	return new File([await response.blob()], book.name, { type })
}

// Falls back to the palette block when the cover is absent or fails to load.
const Thumbnail = ({
	bookId,
	hasCover,
}: {
	bookId: string
	hasCover: boolean
}) => {
	const [failed, setFailed] = useState(false)
	return (
		<span
			className={styles.thumb}
			style={{
				background: coverPalette[bookId.charCodeAt(0) % coverPalette.length],
			}}
			aria-hidden="true"
		>
			{hasCover && !failed && (
				<img
					className={styles.thumbImage}
					src={`/api/books/${encodeURIComponent(bookId)}/cover`}
					alt=""
					loading="lazy"
					decoding="async"
					onError={() => setFailed(true)}
				/>
			)}
		</span>
	)
}

const ProgressBar = ({ value }: { value: number }) => (
	<span className={styles.progress}>
		<span
			className={styles.track}
			// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a styled track keeps the bar thin and themeable.
			role="progressbar"
			aria-label="前回の進捗"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={value}
		>
			<span
				className={styles.fill}
				style={{ width: `${value}%` }}
				aria-hidden="true"
			/>
		</span>
		<span className={styles.percent} aria-hidden="true">
			{value}%
		</span>
	</span>
)

const ResumeBanner = ({
	session,
	hasCover,
	action,
	error,
}: ResumeBannerProps) => (
	<>
		<div className={styles.row}>
			<Thumbnail bookId={session.bookId} hasCover={hasCover} />
			<div className={styles.body}>
				<p className={styles.label}>前回の続き</p>
				<p className={styles.title} title={session.name}>
					{stripExtension(session.name)}
				</p>
				{session.progress !== undefined && (
					<ProgressBar value={session.progress} />
				)}
			</div>
			{action}
		</div>
		{error && (
			<p role="alert" className={styles.error}>
				{error}
			</p>
		)}
	</>
)

const CloudResume = ({
	session,
	cloud,
	onOpen,
}: {
	session: LastSession
	cloud: CloudBook
	onOpen: (file: File) => void
}) => {
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const open = async () => {
		setBusy(true)
		setError('')
		try {
			onOpen(await downloadBook(cloud, session.format))
		} catch {
			setError(
				'本をダウンロードできませんでした。通信状況を確認して、もう一度お試しください。',
			)
			setBusy(false)
		}
	}
	return (
		<ResumeBanner
			session={session}
			hasCover
			error={error}
			action={
				<button
					className={styles.action}
					disabled={busy}
					onClick={() => void open()}
				>
					続きを読む
				</button>
			}
		/>
	)
}

const LocalResume = ({
	session,
	onOpen,
}: {
	session: LastSession
	onOpen: (file: File) => void
}) => {
	const input = useRef<HTMLInputElement>(null)
	const [error, setError] = useState('')
	const choose = async (file: File) => {
		if (!/\.(epub|zip)$/i.test(file.name)) {
			setError('EPUBまたは画像ZIPを選んでください。')
			return
		}
		let bookId: string
		try {
			bookId = await hashBook(file)
		} catch {
			setError('選択したファイルを確認できませんでした。')
			return
		}
		if (bookId !== session.bookId) {
			setError('選択したファイルは前回の本と異なります。')
			return
		}
		setError('')
		onOpen(file)
	}
	return (
		<ResumeBanner
			session={session}
			hasCover={false}
			error={error}
			action={
				<>
					<button
						type="button"
						className={styles.action}
						onClick={() => input.current?.click()}
					>
						ファイルを選んで再開
					</button>
					<input
						ref={input}
						type="file"
						accept=".epub,.zip,application/epub+zip,application/zip"
						hidden
						onChange={(event) => {
							const selected = event.currentTarget.files?.[0]
							event.currentTarget.value = ''
							if (selected) void choose(selected)
						}}
					/>
				</>
			}
		/>
	)
}

// Read once on the client after hydration so server HTML matches the first client render.
export const LastSessionResume = ({ onOpen }: LastSessionResumeProps) => {
	const hydrated = useHydrated()
	const [session] = useState<LastSession | undefined>(() =>
		typeof window === 'undefined' ? undefined : readLastSession(),
	)
	const [cloud, setCloud] = useState<CloudBook>()
	const panelId = useId()
	const [collapsed, setCollapsed] = useState(
		() => typeof window !== 'undefined' && readResumeCollapsed(),
	)
	const toggle = () => {
		const next = !collapsed
		setCollapsed(next)
		try {
			globalThis.localStorage?.setItem(
				resumeCollapsedStorageKey,
				next ? '1' : '0',
			)
		} catch {
			// Storage can be disabled or full; the toggle still works in memory.
		}
	}
	// The local banner shows at once; this cloud lookup upgrades it when the book is catalogued.
	const lookupCloud = useCallback(
		(section: HTMLElement | null) => {
			if (!section || !session) return
			const controller = new AbortController()
			void findCloudBook(session.bookId, controller.signal).then((found) => {
				if (found && !controller.signal.aborted) setCloud(found)
			})
			return () => controller.abort()
		},
		[session],
	)
	if (!hydrated || !session) return null
	return (
		<section
			ref={lookupCloud}
			className={styles.resume}
			aria-label="前回の続き"
		>
			<div id={panelId} className={styles.details} hidden={collapsed}>
				{cloud ? (
					<CloudResume session={session} cloud={cloud} onOpen={onOpen} />
				) : (
					<LocalResume session={session} onOpen={onOpen} />
				)}
			</div>
			<button
				type="button"
				className={styles.toggle}
				aria-label={collapsed ? '前回の続きを表示' : '前回の続きを隠す'}
				aria-expanded={!collapsed}
				aria-controls={panelId}
				onClick={toggle}
			>
				{collapsed ? '前回の続きを表示' : '隠す'}
			</button>
		</section>
	)
}
