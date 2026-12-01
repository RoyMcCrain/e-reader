import { useForm, useStore } from '@tanstack/react-form'
import { useEffect, useRef, useState } from 'react'

import { booksFromResponse } from '#components/library/Library'
import { editFailureMessage, saveBookEdit } from '#lib/library/book-edit-client'
import {
	buildCurrentBookChange,
	currentBookValues,
	hasNoCurrentBookChange,
	genreChoices,
} from '#lib/library/book-edit-form'
import type { CurrentBookValues } from '#lib/library/book-edit-form'
import type { CloudBook } from '#lib/library/types'
import { hashBook } from '#lib/reader/positions'

import styles from '#components/library/CurrentBookEditor.module.css'

// Finds the catalog book for the open file; any failure simply hides the editor.
const findCurrentBook = async (file: File, signal: AbortSignal) => {
	try {
		const [response, id] = await Promise.all([
			fetch('/api/books', { credentials: 'same-origin', signal }),
			hashBook(file),
		])
		if (!response.ok) {
			await response.body?.cancel()
			return undefined
		}
		const books = booksFromResponse(await response.json())
		return books.find((book) => book.id === id)
	} catch {
		return undefined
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

// Shown only when the open local file is a catalog book; it edits just that one book.
export const CurrentBookEditor = ({ file }: { file: File | undefined }) => {
	const [found, setFound] = useState<{ file: File; book: CloudBook }>()

	useEffect(() => {
		if (!file) return
		const controller = new AbortController()
		void findCurrentBook(file, controller.signal).then((book) => {
			if (!controller.signal.aborted && book) setFound({ file, book })
		})
		return () => controller.abort()
	}, [file])

	// A result for an earlier file is ignored, so the editor never shows another book.
	if (!file || found?.file !== file) return null
	return (
		<section className={styles.group} aria-labelledby="current-book-heading">
			<h2 id="current-book-heading">書籍情報</h2>
			<CurrentBookForm
				key={found.book.id}
				book={found.book}
				onSaved={(book) =>
					setFound((current) =>
						current?.file === file ? { file, book } : current,
					)
				}
			/>
		</section>
	)
}
