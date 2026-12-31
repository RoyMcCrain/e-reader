import { useRef, useState } from 'react'

import { useReaderApp } from '#components/providers/ReaderProvider'
import { Icon } from '#components/reader/Icon'
import {
	bookFileAccept,
	hasBookFileExtension,
	unsupportedBookFileMessage,
} from '#lib/library/file-name'

interface LocalFileButtonProps {
	iconOnly?: boolean
}

export const LocalFileButton = ({ iconOnly = false }: LocalFileButtonProps) => {
	const { setFile } = useReaderApp()
	const input = useRef<HTMLInputElement>(null)
	const [message, setMessage] = useState('')
	const label = 'ファイルを開く'
	return (
		<>
			<button
				type="button"
				aria-label={iconOnly ? label : undefined}
				title={iconOnly ? label : undefined}
				onClick={() => input.current?.click()}
			>
				{iconOnly ? <Icon name="folder-open" /> : label}
			</button>
			<input
				ref={input}
				type="file"
				accept={bookFileAccept}
				hidden
				onChange={(event) => {
					const selected = event.currentTarget.files?.[0]
					event.currentTarget.value = ''
					if (!selected) return
					if (!hasBookFileExtension(selected.name)) {
						setMessage(unsupportedBookFileMessage)
						return
					}
					setMessage('')
					setFile(selected)
				}}
			/>
			{message && <span role="alert">{message}</span>}
		</>
	)
}
