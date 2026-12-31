import type { CloudBook } from './types.ts'

type BookFormat = CloudBook['format']

const bookExtensionPattern = /\.(epub|zip)$/i

export const bookFileAccept = '.epub,.zip,application/epub+zip,application/zip'
export const unsupportedBookFileMessage = 'EPUBまたは画像ZIPを選んでください。'

// Control bytes are forbidden in filenames at both validation boundaries.
// oxlint-disable-next-line no-control-regex
export const filenamePattern = /^[^/\\\u0000-\u001f\u007f]{1,240}$/u

export const hasBookFileExtension = (name: string) =>
	bookExtensionPattern.test(name)

// The editable part of a book file name: the extension is fixed by the book format.
export const fileBaseName = (name: string) =>
	name.replace(bookExtensionPattern, '')

// A base typed with its own extension (e.g. `本.epub`) is not doubled.
export const fileNameFor = (base: string, format: BookFormat) => {
	const suffix = `.${format}`
	const trimmed = base.trim()
	const bare = trimmed.toLowerCase().endsWith(suffix)
		? trimmed.slice(0, -suffix.length)
		: trimmed
	return `${bare}${suffix}`
}

// A full name is valid for a format only with that extension and a nonblank base.
export const fileNameMatchesFormat = (name: string, format: BookFormat) => {
	const suffix = `.${format}`
	return (
		name.toLowerCase().endsWith(suffix) &&
		name.slice(0, -suffix.length).trim() !== ''
	)
}
