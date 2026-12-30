import { useRef, useState } from 'react'

import { editFailureMessage, saveBookEdit } from '#lib/library/book-edit-client'
import type { SaveResult } from '#lib/library/book-edit-client'
import type { BookEditRequest } from '#lib/library/book-edits'

type SavedEdit = Extract<SaveResult, { ok: true }>

export const useBookEditSubmit = () => {
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState('')
	// A ref closes the gap between two rapid submits before the state update lands.
	const inFlight = useRef(false)

	const submitEdit = async (
		request: BookEditRequest,
		onSuccess: (result: SavedEdit) => void,
	) => {
		if (inFlight.current) return
		inFlight.current = true
		setSaving(true)
		setError('')
		try {
			const result = await saveBookEdit(request)
			if (!result.ok) {
				setError(editFailureMessage(result.status))
				return
			}
			onSuccess(result)
		} catch {
			setError(editFailureMessage(0))
		} finally {
			inFlight.current = false
			setSaving(false)
		}
	}

	return { saving, error, setError, inFlight, submitEdit }
}
