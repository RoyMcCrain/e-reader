import type { Dispatch, Ref, SetStateAction } from 'react'

import type { ReaderArchive } from '#components/reader/reader-session'
import { fileBaseName } from '#lib/library/file-name'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/reader/Reader.module.css'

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
		<p className={styles.finishCardTitle}>{fileBaseName(nextBook.name)}</p>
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

interface ReaderStageProps {
	fileName: string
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
	fileName,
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
		<h1 className={styles.srOnly}>{fileName}</h1>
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
