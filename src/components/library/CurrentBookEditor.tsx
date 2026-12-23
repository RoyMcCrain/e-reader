import { useForm, useStore } from '@tanstack/react-form'
import { useCallback, useRef, useState } from 'react'

import { useReadingStatuses } from '#components/library/use-reading-statuses'
import { Icon } from '#components/reader/Icon'
import { editFailureMessage, saveBookEdit } from '#lib/library/book-edit-client'
import {
	buildCurrentBookChange,
	currentBookValues,
	hasNoCurrentBookChange,
	genreChoices,
} from '#lib/library/book-edit-form'
import type { CurrentBookValues } from '#lib/library/book-edit-form'
import { readCatalog } from '#lib/library/catalog'
import { statusOf } from '#lib/library/reading-status'
import type { CloudBook } from '#lib/library/types'
import { hashBook } from '#lib/reader/positions'

import styles from '#components/library/CurrentBookEditor.module.css'

type Lookup =
	| { state: 'found'; book: CloudBook }
	| { state: 'missing' }
	| { state: 'failed' }

// Finds the catalog book for the open file, keeping "not in the catalog" apart from errors.
const findCurrentBook = async (
	file: File,
	signal: AbortSignal,
): Promise<Lookup> => {
	try {
		const [result, id] = await Promise.all([
			readCatalog(signal),
			hashBook(file),
		])
		if (!result.ok) return { state: 'failed' }
		const book = result.books.find((entry) => entry.id === id)
		return book ? { state: 'found', book } : { state: 'missing' }
	} catch {
		return { state: 'failed' }
	}
}

// One message at a time: a save error, an invalid draft, or the saved state.
const FormStatus = ({
	error,
	invalid,
	saved,
}: {
	error: string
	invalid: boolean
	saved: boolean
}) => {
	if (error)
		return (
			<p role="alert" className={styles.error}>
				{error}
			</p>
		)
	if (invalid)
		return <p className={styles.error}>入力内容を確認してください。</p>
	if (saved)
		return <output className={styles.status}>書籍情報を保存しました。</output>
	return null
}

const statusChoices = [
	{ value: 'unread', label: '未読', icon: 'circle' },
	{ value: 'reading', label: '途中', icon: 'clock' },
	{ value: 'finished', label: '完了', icon: 'check' },
] as const

const ReadingStatusControl = ({ bookId }: { bookId: string }) => {
	const reading = useReadingStatuses()
	const current =
		reading.statuses === undefined
			? undefined
			: statusOf(reading.statuses, bookId)
	const labelId = `reading-status-${bookId}`
	return (
		<div className={styles.field}>
			<span id={labelId}>読書状態</span>
			<fieldset className={styles.statusChoices} aria-labelledby={labelId}>
				{statusChoices.map((choice) => (
					<button
						key={choice.value}
						type="button"
						className={
							current === choice.value
								? `${styles.statusChoice} ${styles.statusChoiceActive}`
								: styles.statusChoice
						}
						aria-label={`読書状態を${choice.label}にする`}
						aria-pressed={current === choice.value}
						title={choice.label}
						disabled={
							reading.statuses === undefined || reading.savingIds.has(bookId)
						}
						onClick={() => {
							if (current !== choice.value)
								void reading.setStatus(bookId, choice.value)
						}}
					>
						<Icon name={choice.icon} />
					</button>
				))}
			</fieldset>
			{reading.error && (
				<p role="alert" className={styles.error}>
					{reading.error}
				</p>
			)}
		</div>
	)
}

// Only one book is ever edited here; the form is remounted for each committed book.
const CurrentBookForm = ({
	book,
	onSaved,
}: {
	book: CloudBook
	onSaved: (book: CloudBook) => void
}) => {
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	const [saved, setSaved] = useState(false)
	// A ref closes the gap between two rapid submits before the state update lands.
	const inFlight = useRef(false)
	const form = useForm({
		defaultValues: currentBookValues(book),
		onSubmit: async ({ value }: { value: CurrentBookValues }) => {
			const request = buildCurrentBookChange(book, value)
			if (inFlight.current || !request) return
			inFlight.current = true
			setSaving(true)
			setError('')
			setSaved(false)
			try {
				const result = await saveBookEdit(request)
				if (!result.ok) {
					setError(editFailureMessage(result.status))
					return
				}
				const committed = result.books.find((entry) => entry.id === book.id)
				if (!committed) {
					setError(editFailureMessage(0))
					return
				}
				form.reset(currentBookValues(committed))
				setSaved(true)
				onSaved(committed)
			} catch {
				setError(editFailureMessage(0))
			} finally {
				inFlight.current = false
				setSaving(false)
			}
		},
	})
	const values = useStore(form.store, (state) => state.values)
	const request = buildCurrentBookChange(book, values)
	const unchanged = hasNoCurrentBookChange(book, values)

	return (
		<form
			className={styles.form}
			onSubmit={(event) => {
				event.preventDefault()
				void form.handleSubmit()
			}}
		>
			<form.Field name="name">
				{(field) => (
					<label className={styles.field}>
						ファイル名
						<span className={styles.nameRow}>
							<input
								type="text"
								value={field.state.value}
								disabled={saving}
								onChange={(event) =>
									field.handleChange(event.currentTarget.value)
								}
							/>
							<span className={styles.extension}>.{book.format}</span>
						</span>
					</label>
				)}
			</form.Field>
			<form.Field name="authors">
				{(field) => (
					<label className={styles.field}>
						著者（1行に1名）
						<textarea
							value={field.state.value}
							disabled={saving}
							onChange={(event) =>
								field.handleChange(event.currentTarget.value)
							}
						/>
					</label>
				)}
			</form.Field>
			<form.Field name="genre">
				{(field) => (
					<label className={styles.field}>
						ジャンル（空欄で未分類）
						<select
							value={field.state.value}
							disabled={saving}
							onChange={(event) =>
								field.handleChange(event.currentTarget.value)
							}
						>
							{genreChoices.map((choice) => (
								<option key={choice.label} value={choice.value}>
									{choice.label}
								</option>
							))}
						</select>
					</label>
				)}
			</form.Field>
			<form.Field name="series">
				{(field) => (
					<label className={styles.field}>
						シリーズ（空欄で未設定）
						<input
							type="text"
							value={field.state.value}
							disabled={saving}
							onChange={(event) =>
								field.handleChange(event.currentTarget.value)
							}
						/>
					</label>
				)}
			</form.Field>
			<ReadingStatusControl bookId={book.id} />
			<FormStatus
				error={error}
				invalid={!unchanged && !request}
				saved={saved && unchanged}
			/>
			<button type="submit" disabled={saving || !request}>
				{saving ? '保存しています…' : '書籍情報を保存'}
			</button>
		</form>
	)
}

// Mirrors the form's labels and control heights so the settings below stay put
// when the lookup finishes. Once settled it stays as an invisible spacer.
const CurrentBookSkeleton = ({ settled }: { settled: boolean }) => (
	<div
		className={
			settled ? `${styles.form} ${styles.skeletonSettled}` : styles.form
		}
		aria-hidden="true"
	>
		{[
			'ファイル名',
			'著者（1行に1名）',
			'ジャンル（空欄で未分類）',
			'シリーズ（空欄で未設定）',
			'読書状態',
		].map((label) => (
			<div key={label} className={styles.field}>
				{label}
				<span
					className={
						label.startsWith('著者')
							? `${styles.skeleton} ${styles.skeletonTall}`
							: styles.skeleton
					}
				/>
			</div>
		))}
		<span className={`${styles.skeleton} ${styles.skeletonButton}`} />
	</div>
)

const notices = {
	missing: 'この本は書庫にありません。書庫の本だけ書籍情報を編集できます。',
	failed: '書籍情報を読み込めませんでした。',
}

// Shown whenever a book is open; only a catalog book gets the edit form.
export const CurrentBookEditor = ({ file }: { file: File | undefined }) => {
	const [result, setResult] = useState<{ file: File; lookup: Lookup }>()
	// Runs when the section mounts or the file changes; cleanup aborts the stale lookup.
	const lookupRef = useCallback(
		(section: HTMLElement | null) => {
			if (!section || !file) return
			const controller = new AbortController()
			void findCurrentBook(file, controller.signal).then((lookup) => {
				if (!controller.signal.aborted) setResult({ file, lookup })
			})
			return () => controller.abort()
		},
		[file],
	)

	if (!file) return null
	// A result for an earlier file is ignored, so the editor never shows another book.
	const lookup = result?.file === file ? result.lookup : undefined
	return (
		<section
			ref={lookupRef}
			className={styles.group}
			aria-labelledby="current-book-heading"
			aria-busy={lookup === undefined}
		>
			<h2 id="current-book-heading">書籍情報</h2>
			{lookup?.state === 'found' ? (
				<CurrentBookForm
					key={lookup.book.id}
					book={lookup.book}
					onSaved={(saved) =>
						setResult((current) =>
							current?.file === file
								? { file, lookup: { state: 'found', book: saved } }
								: current,
						)
					}
				/>
			) : (
				// The skeleton always reserves the form's height; once the lookup ends it
				// is hidden and the notice sits on top in the same space.
				<div className={styles.placeholder}>
					<CurrentBookSkeleton settled={lookup !== undefined} />
					{lookup === undefined ? (
						<output className={styles.srOnly}>
							書籍情報を読み込んでいます…
						</output>
					) : (
						<p className={styles.notice}>{notices[lookup.state]}</p>
					)}
				</div>
			)}
		</section>
	)
}
