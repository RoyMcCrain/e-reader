import { useForm } from '@tanstack/react-form'
import { useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'

import type { SeriesFrom } from '#components/library/library-types'
import { Icon } from '#components/reader/Icon'
import { editFailureMessage, saveBookEdit } from '#lib/library/book-edit-client'
import { parseSeriesRenameRequest } from '#lib/library/book-edits'
import type { CloudBook } from '#lib/library/types'

import bookshelfStyles from '#components/library/Bookshelf.module.css'
import styles from '#components/library/LibraryEditor.module.css'

// Moves every volume in the current series to the new name; the destination stays
// in the server's rules, so a name that already exists is refused with 409.
// The dialog sits outside the heading row, so the trigger keeps its place.
export const SeriesRename = ({
	series,
	from,
	onRenamed,
	className,
}: {
	series: string
	from?: SeriesFrom
	onRenamed: (books: CloudBook[]) => void
	className?: string
}) => {
	const navigate = useNavigate()
	const dialog = useRef<HTMLDialogElement>(null)
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	// A ref closes the gap between two rapid submits before the state update lands.
	const inFlight = useRef(false)
	const form = useForm({
		defaultValues: { name: series },
		onSubmit: async ({ value }) => {
			if (inFlight.current) return
			const request = parseSeriesRenameRequest(series, value.name)
			if (!request) {
				setError('新しいシリーズ名を入力してください。')
				return
			}
			inFlight.current = true
			setSaving(true)
			setError('')
			try {
				const result = await saveBookEdit(request)
				if (!result.ok) {
					setError(editFailureMessage(result.status))
					return
				}
				// The route only changes the search, so the list must take the committed books.
				onRenamed(result.books)
				dialog.current?.close()
				void navigate({
					to: '/bookshelf/series',
					search: { name: request.to, from },
					replace: true,
				})
			} catch {
				setError(editFailureMessage(0))
			} finally {
				inFlight.current = false
				setSaving(false)
			}
		},
	})
	const open = () => {
		form.reset({ name: series })
		setError('')
		dialog.current?.showModal()
	}

	const close = () => {
		if (!inFlight.current) dialog.current?.close()
	}

	return (
		<>
			<button
				type="button"
				data-icon-button
				className={`${bookshelfStyles.roundIconButton} ${className ?? ''}`}
				aria-haspopup="dialog"
				aria-label="シリーズ名を変更"
				title="シリーズ名を変更"
				onClick={open}
			>
				<Icon name="pencil" />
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
					onSubmit={(event) => {
						event.preventDefault()
						void form.handleSubmit()
					}}
					className={styles.form}
					aria-labelledby="series-rename-title"
				>
					<h2 id="series-rename-title">シリーズ名の変更</h2>
					<form.Field name="name">
						{(field) => (
							<label>
								新しいシリーズ名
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
