import type { CloudBook } from '#lib/library/types'

const mimeTypes = {
	epub: 'application/epub+zip',
	zip: 'application/zip',
} as const

export const bookMimeType = (format: CloudBook['format']) => mimeTypes[format]
