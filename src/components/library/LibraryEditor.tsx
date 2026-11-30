import { useRef, useState } from 'react'
import type { FormEvent } from 'react'

import { editFailureMessage, saveBookEdit } from '#lib/library/book-edit-client'
import {
	bookListLabel,
	buildBooksChange,
	draftFor,
	editListLimit,
	emptyEditForm,
	genreChoices,
	toggleSelection,
	visibleEditRows,
} from '#lib/library/book-edit-form'
import type { EditForm } from '#lib/library/book-edit-form'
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
	title: '表示名',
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
	placeholder,
}: {
	name: FieldName
	field: EditForm[FieldName]
	onChange: (next: EditForm[FieldName]) => void
	kind?: 'text' | 'textarea' | 'select'
	placeholder?: string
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
				<input
					type="text"
					aria-label={label}
					value={field.value}
					placeholder={placeholder}
					disabled={!field.apply}
					onChange={(event) => handleChange(event.currentTarget.value)}
				/>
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
							{bookListLabel(book)}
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
	const [form, setForm] = useState<EditForm>(emptyEditForm)
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	// A ref closes the gap between two rapid submits before the state update lands.
	const inFlight = useRef(false)
	const single = selected.size === 1
	const request = buildBooksChange([...selected], form)

	// A changed selection starts a fresh draft, so edits never carry over to other books.
	const changeSelection = (next: Set<string>) => {
		const [only] = next.size === 1 ? [...next] : []
		setSelected(next)
		setForm(draftFor(books.find((book) => book.id === only)))
		setError('')
	}

	const save = async (event: FormEvent) => {
		event.preventDefault()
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
			setForm(emptyEditForm)
			onSaved(result.books)
		} catch {
			setError(editFailureMessage(0))
		} finally {
			inFlight.current = false
			setSaving(false)
		}
	}

	// Escape and the close button are refused while a save is in flight.
	const close = () => {
		if (!inFlight.current) dialog.current?.close()
	}

	const singleBook = single
		? books.find((book) => selected.has(book.id))
		: undefined

	return (
		<>
			<button type="button" onClick={() => dialog.current?.showModal()}>
				書籍情報を編集
			</button>
			<dialog
				ref={dialog}
				className={styles.dialog}
				aria-labelledby="editor-title"
				onCancel={(event) => {
					if (inFlight.current) event.preventDefault()
				}}
			>
				<form onSubmit={(event) => void save(event)} className={styles.form}>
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
							<FieldRow
								name="title"
								field={form.title}
								placeholder={singleBook?.name}
								onChange={(title) => setForm({ ...form, title })}
							/>
						)}
						<FieldRow
							name="authors"
							field={form.authors}
							kind="textarea"
							onChange={(authors) => setForm({ ...form, authors })}
						/>
						<FieldRow
							name="genre"
							field={form.genre}
							kind="select"
							onChange={(genre) => setForm({ ...form, genre })}
						/>
						<FieldRow
							name="series"
							field={form.series}
							onChange={(series) => setForm({ ...form, series })}
						/>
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
