import type { CloudBook } from '#lib/library/types'

const mimeTypes = {
	epub: 'application/epub+zip',
	zip: 'application/zip',
} as const

export const validBookFormat = (value: unknown): value is CloudBook['format'] =>
	value === 'epub' || value === 'zip'

export const bookMimeType = (format: CloudBook['format']) => mimeTypes[format]
