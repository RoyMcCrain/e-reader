import { useForm, useStore } from '@tanstack/react-form'
import { useRef, useState } from 'react'

import { Icon } from '#components/reader/Icon'
import { editFailureMessage, saveBookEdit } from '#lib/library/book-edit-client'
import {
	checkedBooksChange,
	draftFor,
	editListLimit,
	emptyEditForm,
	genreChoices,
	toggleSelection,
	visibleEditRows,
} from '#lib/library/book-edit-form'
import type { EditForm, FieldChoice } from '#lib/library/book-edit-form'
import { filterBooks } from '#lib/library/bookshelf'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/LibraryEditor.module.css'

interface LibraryEditorProps {
	books: CloudBook[]
	onSaved: (books: CloudBook[]) => void
}

type FieldName = keyof EditForm

const matchesQuery = (book: CloudBook, query: string) =>
	filterBooks([book], { query, format: 'all' }).length > 0

const fieldLabels: Record<FieldName, string> = {
	name: 'ファイル名',
	authors: '著者（1行に1名）',
	genre: 'ジャンル（空欄で未分類）',
	series: 'シリーズ（空欄で未設定）',
}

// Each field keeps its own tick box so an untouched value is never sent.
const FieldRow = ({
	name,
	field,
	onChange,
	kind = 'text',
	extension,
}: {
	name: FieldName
	field: FieldChoice
	onChange: (next: FieldChoice) => void
	kind?: 'text' | 'textarea' | 'select'
	extension?: string
}) => {
	const label = fieldLabels[name]
	const handleChange = (value: string) => onChange({ ...field, value })
	return (
		<div className={styles.field}>
			<label className={styles.check}>
				<input
					type="checkbox"
					checked={field.apply}
					onChange={(event) =>
						onChange({ ...field, apply: event.currentTarget.checked })
					}
				/>
				{label}を変更する
			</label>
			{kind === 'select' ? (
				<select
					aria-label={label}
					value={field.value}
					disabled={!field.apply}
					onChange={(event) => handleChange(event.currentTarget.value)}
				>
					{genreChoices.map((choice) => (
						<option key={choice.label} value={choice.value}>
							{choice.label}
						</option>
					))}
				</select>
			) : kind === 'textarea' ? (
				<textarea
					aria-label={label}
					value={field.value}
					disabled={!field.apply}
					onChange={(event) => handleChange(event.currentTarget.value)}
				/>
			) : (
				<span className={styles.nameRow}>
					<input
						type="text"
						aria-label={label}
						value={field.value}
						disabled={!field.apply}
						onChange={(event) => handleChange(event.currentTarget.value)}
					/>
					{extension && <span className={styles.extension}>{extension}</span>}
				</span>
			)}
		</div>
	)
}

// Search only narrows the visible rows; the selection is changed by its checkboxes alone.
const BookPicker = ({
	books,
	selected,
	disabled,
	onChange,
}: {
	books: CloudBook[]
	selected: Set<string>
	disabled: boolean
	onChange: (next: Set<string>) => void
}) => {
	const [query, setQuery] = useState('')
	const visible = visibleEditRows(books, query, matchesQuery)
	return (
		<>
			<label>
				検索
				<input
					type="search"
					value={query}
					disabled={disabled}
					onChange={(event) => setQuery(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key === 'Enter' && !event.nativeEvent.isComposing)
							event.preventDefault()
					}}
				/>
			</label>
			<p aria-live="polite">{selected.size} 冊を選択中</p>
			<div className={styles.actions}>
				<button
					type="button"
					onClick={() => onChange(new Set())}
					disabled={disabled || selected.size === 0}
				>
					選択を解除
				</button>
			</div>
			<ul className={styles.list} aria-label="編集する本">
				{visible.rows.map((book) => (
					<li key={book.id}>
						<label>
							<input
								type="checkbox"
								checked={selected.has(book.id)}
								disabled={disabled}
								onChange={() => onChange(toggleSelection(selected, book.id))}
							/>
							{book.name}
						</label>
					</li>
				))}
			</ul>
			{visible.overflow && (
				<p>
					{visible.total} 件中 {editListLimit}{' '}
					件を表示しています。検索で絞り込んでください。
				</p>
			)}
		</>
	)
}

export const LibraryEditor = ({ books, onSaved }: LibraryEditorProps) => {
	const dialog = useRef<HTMLDialogElement>(null)
	const [selected, setSelected] = useState<Set<string>>(new Set())
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	// A ref closes the gap between two rapid submits before the state update lands.
	const inFlight = useRef(false)
	const single = selected.size === 1
	const singleBook = single
		? books.find((book) => selected.has(book.id))
		: undefined
	const form = useForm({
		defaultValues: emptyEditForm,
		onSubmit: async ({ value }) => {
			const request = checkedBooksChange([...selected], value, singleBook)
			if (inFlight.current || !request) return
			inFlight.current = true
			setSaving(true)
			setError('')
			try {
				const result = await saveBookEdit(request)
				if (!result.ok) {
					setError(editFailureMessage(result.status))
					return
				}
				setSelected(new Set())
				form.reset(emptyEditForm)
				onSaved(result.books)
			} catch {
				setError(editFailureMessage(0))
			} finally {
				inFlight.current = false
				setSaving(false)
			}
		},
	})
	const values = useStore(form.store, (state) => state.values)
	const request = checkedBooksChange([...selected], values, singleBook)

	// A changed selection starts a fresh draft, so edits never carry over to other books.
	const changeSelection = (next: Set<string>) => {
		const [only] = next.size === 1 ? [...next] : []
		setSelected(next)
		// Keeping the empty defaults stops the next render from overwriting this draft.
		form.reset(draftFor(books.find((book) => book.id === only)), {
			keepDefaultValues: true,
		})
		setError('')
	}

	// Escape and the close button are refused while a save is in flight.
	const close = () => {
		if (!inFlight.current) dialog.current?.close()
	}

	return (
		<>
			<button
				type="button"
				aria-haspopup="dialog"
				aria-label="書籍情報を編集"
				title="書籍情報を編集"
				onClick={() => dialog.current?.showModal()}
			>
				<Icon name="pencil" />
			</button>
			<dialog
				ref={dialog}
				className={styles.dialog}
				aria-labelledby="editor-title"
				onCancel={(event) => {
					if (inFlight.current) event.preventDefault()
				}}
			>
				<form
					onSubmit={(event) => {
						event.preventDefault()
						void form.handleSubmit()
					}}
					className={styles.form}
				>
					<h2 id="editor-title">書籍情報を編集</h2>
					<BookPicker
						books={books}
						selected={selected}
						disabled={saving}
						onChange={changeSelection}
					/>
					<fieldset disabled={selected.size === 0 || saving}>
						<legend>変更内容</legend>
						{single && (
							<form.Field name="name">
								{(field) => (
									<FieldRow
										name="name"
										field={field.state.value}
										extension={singleBook && `.${singleBook.format}`}
										onChange={field.handleChange}
									/>
								)}
							</form.Field>
						)}
						<form.Field name="authors">
							{(field) => (
								<FieldRow
									name="authors"
									field={field.state.value}
									kind="textarea"
									onChange={field.handleChange}
								/>
							)}
						</form.Field>
						<form.Field name="genre">
							{(field) => (
								<FieldRow
									name="genre"
									field={field.state.value}
									kind="select"
									onChange={field.handleChange}
								/>
							)}
						</form.Field>
						<form.Field name="series">
							{(field) => (
								<FieldRow
									name="series"
									field={field.state.value}
									onChange={field.handleChange}
								/>
							)}
						</form.Field>
					</fieldset>
					{error && (
						<p role="alert" className={styles.error}>
							{error}
						</p>
					)}
					<div className={styles.actions}>
						<button type="submit" disabled={saving || !request}>
							{saving ? '保存しています…' : '変更を保存'}
						</button>
						<button type="button" onClick={close} disabled={saving}>
							閉じる
						</button>
					</div>
				</form>
			</dialog>
		</>
	)
}
