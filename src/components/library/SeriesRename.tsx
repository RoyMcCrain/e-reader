import { useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'

import { editFailureMessage, saveBookEdit } from '#lib/library/book-edit-client'
import { parseReadLaterSeriesName } from '#lib/library/metadata'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/LibraryEditor.module.css'

type SeriesFrom = '/' | '/bookshelf' | '/history'

// Moves every volume in the current series to the new name; the destination stays
// in the server's rules, so a name that already exists is refused with 409.
// The dialog sits outside the heading row, so the trigger keeps its place.
export const SeriesRename = ({
	series,
	from,
	onRenamed,
}: {
	series: string
	from?: SeriesFrom
	onRenamed: (books: CloudBook[]) => void
}) => {
	const navigate = useNavigate()
	const dialog = useRef<HTMLDialogElement>(null)
	const [name, setName] = useState(series)
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	// A ref closes the gap between two rapid submits before the state update lands.
	const inFlight = useRef(false)

	const open = () => {
		setName(series)
		setError('')
		dialog.current?.showModal()
	}

	const close = () => {
		if (!inFlight.current) dialog.current?.close()
	}

	const rename = async (event: FormEvent) => {
		event.preventDefault()
		if (inFlight.current) return
		const target = parseReadLaterSeriesName(name)
		if (target === undefined || target === series) {
			setError('新しいシリーズ名を入力してください。')
			return
		}
		inFlight.current = true
		setSaving(true)
		setError('')
		try {
			const result = await saveBookEdit({
				kind: 'rename-series',
				from: series,
				to: target,
			})
			if (!result.ok) {
				setError(editFailureMessage(result.status))
				return
			}
			// The route only changes the search, so the list must take the committed books.
			onRenamed(result.books)
			dialog.current?.close()
			void navigate({
				to: '/bookshelf/series',
				search: { name: target, from },
				replace: true,
			})
		} catch {
			setError(editFailureMessage(0))
		} finally {
			inFlight.current = false
			setSaving(false)
		}
	}

	return (
		<>
			<button type="button" onClick={open}>
				シリーズ名を変更
			</button>
			<dialog
				ref={dialog}
				className={styles.dialog}
				aria-labelledby="series-rename-title"
				onCancel={(event) => {
					if (inFlight.current) event.preventDefault()
				}}
			>
				<form
					onSubmit={(event) => void rename(event)}
					className={styles.form}
					aria-labelledby="series-rename-title"
				>
					<h2 id="series-rename-title">シリーズ名の変更</h2>
					<label>
						新しいシリーズ名
						<input
							type="text"
							value={name}
							disabled={saving}
							onChange={(event) => setName(event.currentTarget.value)}
						/>
					</label>
					{error && (
						<p role="alert" className={styles.error}>
							{error}
						</p>
					)}
					<div className={styles.actions}>
						<button type="submit" disabled={saving}>
							{saving ? '変更しています…' : 'シリーズ名を保存'}
						</button>
						<button type="button" onClick={close} disabled={saving}>
							やめる
						</button>
					</div>
				</form>
			</dialog>
		</>
	)
}
