import type { BookChanges, BookEditRequest } from './book-edits.ts'
import { maxBookEditIds, parseBookEditRequest } from './book-edits.ts'
import { fileBaseName, fileNameFor } from './file-name.ts'
import { genreFilterOptions } from './genres.ts'
import type { CloudBook } from './types'

// Shown before the full list so thousands of books never all enter the DOM.
export const editListLimit = 50

export interface FieldChoice {
	apply: boolean
	value: string
}

export interface EditForm {
	name: FieldChoice
	authors: FieldChoice
	genre: FieldChoice
	series: FieldChoice
}

export const emptyEditForm: EditForm = {
	name: { apply: false, value: '' },
	authors: { apply: false, value: '' },
	genre: { apply: false, value: '' },
	series: { apply: false, value: '' },
}

// Genre choices: an empty value stands for unclassified, and the 'all' filter is not a value.
export const genreChoices = genreFilterOptions
	.filter((option) => option.value !== 'all')
	.map((option) => ({
		value: option.value === 'unclassified' ? '' : option.value,
		label: option.label,
	}))

const authorsOf = (book: CloudBook) => [
	...new Set(
		[book.author, ...(book.authors ?? [])]
			.map((name) => name?.trim())
			.filter((name): name is string => Boolean(name)),
	),
]

// Pre-fills a single book's current values; every field stays unticked until changed.
export const draftFor = (book: CloudBook | undefined): EditForm => {
	if (!book) return emptyEditForm
	return {
		name: { apply: false, value: fileBaseName(book.name) },
		authors: { apply: false, value: authorsOf(book).join('\n') },
		genre: { apply: false, value: book.genre ?? '' },
		series: { apply: false, value: book.series ?? '' },
	}
}

// The settings editor's plain values for the one book currently open in the reader.
export interface CurrentBookValues {
	name: string
	authors: string
	genre: string
	series: string
}

// The name field holds only the base; the extension is fixed by the book format.
export const currentBookValues = (book: CloudBook): CurrentBookValues => ({
	name: fileBaseName(book.name),
	authors: authorsOf(book).join('\n'),
	genre: book.genre ?? '',
	series: book.series ?? '',
})

// A search narrows the visible rows; it never changes which books are selected.
export const visibleEditRows = (
	books: CloudBook[],
	query: string,
	matches: (book: CloudBook, query: string) => boolean,
) => {
	const trimmed = query.trim()
	const matched = trimmed
		? books.filter((book) => matches(book, trimmed))
		: books
	return {
		rows: matched.slice(0, editListLimit),
		overflow: matched.length > editListLimit,
		total: matched.length,
	}
}

export const toggleSelection = (selected: Set<string>, id: string) => {
	const next = new Set(selected)
	if (next.has(id)) next.delete(id)
	else next.add(id)
	return next
}

const authorLines = (value: string) =>
	value
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')

// Only ticked fields are sent; an empty value that is ticked is an explicit clear.
// A ticked name is the base plus the format extension of the one selected book.
const ticked = (form: EditForm, single: CloudBook | undefined): BookChanges => {
	const changes: BookChanges = {}
	if (single && form.name.apply)
		changes.name = fileNameFor(form.name.value.trim(), single.format)
	if (form.authors.apply) changes.authors = authorLines(form.authors.value)
	if (form.genre.apply) changes.genre = form.genre.value as BookChanges['genre']
	if (form.series.apply) changes.series = form.series.value.trim()
	return changes
}

// The name is only applied when the selection is exactly one book, whose format is known.
export const buildBooksChange = (
	ids: string[],
	form: EditForm,
	single: CloudBook | undefined,
): BookEditRequest | undefined => {
	if (ids.length === 0 || ids.length > maxBookEditIds) return undefined
	const changes = ticked(form, ids.length === 1 ? single : undefined)
	if (Object.keys(changes).length === 0) return undefined
	return { kind: 'books', ids, changes }
}

const uniqueAuthorLines = (value: string) => [...new Set(authorLines(value))]

// Only fields whose trimmed value differs from the prefilled book are kept.
// A blank base is not a clear: it becomes a bare extension that the shared schema rejects.
const changedFields = (book: CloudBook, values: CurrentBookValues) => {
	const base = values.name.trim()
	const authors = uniqueAuthorLines(values.authors)
	const series = values.series.trim()
	const changes: BookChanges = {}
	if (base !== fileBaseName(book.name).trim())
		changes.name = fileNameFor(base, book.format)
	if (authors.join('\n') !== authorsOf(book).join('\n'))
		changes.authors = authors
	if (values.genre !== (book.genre ?? ''))
		changes.genre = values.genre as BookChanges['genre']
	if (series !== (book.series ?? '').trim()) changes.series = series
	return changes
}

export const hasNoCurrentBookChange = (
	book: CloudBook,
	values: CurrentBookValues,
) => Object.keys(changedFields(book, values)).length === 0

// Only real changes reach the shared schema, so an unchanged form sends nothing.
export const buildCurrentBookChange = (
	book: CloudBook,
	values: CurrentBookValues,
): BookEditRequest | undefined => {
	const changes = changedFields(book, values)
	if (Object.keys(changes).length === 0) return undefined
	return parseBookEditRequest({ kind: 'books', ids: [book.id], changes })
}

// The bulk form's values pass the shared schema before they can become a request.
export const checkedBooksChange = (
	ids: string[],
	form: EditForm,
	single: CloudBook | undefined,
) => parseBookEditRequest(buildBooksChange(ids, form, single))
