import type { BookChanges, BookEditRequest } from './book-edits.ts'
import { maxBookEditIds } from './book-edits.ts'
import { genreFilterOptions } from './genres.ts'
import type { CloudBook } from './types'

// Shown before the full list so thousands of books never all enter the DOM.
export const editListLimit = 50

export interface FieldChoice {
	apply: boolean
	value: string
}

export interface EditForm {
	title: FieldChoice
	authors: FieldChoice
	genre: FieldChoice
	series: FieldChoice
}

export const emptyEditForm: EditForm = {
	title: { apply: false, value: '' },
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

// Pre-fills a single book's current values; every field stays unticked until changed.
export const draftFor = (book: CloudBook | undefined): EditForm => {
	if (!book) return emptyEditForm
	const authors = [...new Set([book.author, ...(book.authors ?? [])])]
		.filter((name): name is string => Boolean(name))
		.join('\n')
	return {
		title: { apply: false, value: book.title ?? '' },
		authors: { apply: false, value: authors },
		genre: { apply: false, value: book.genre ?? '' },
		series: { apply: false, value: book.series ?? '' },
	}
}

// The file name stays visible so books with the same display title can be told apart.
export const bookListLabel = (book: CloudBook) =>
	book.title ? `${book.title}（${book.name}）` : book.name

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
const ticked = (form: EditForm, single: boolean): BookChanges => {
	const changes: BookChanges = {}
	if (single && form.title.apply) changes.title = form.title.value.trim()
	if (form.authors.apply) changes.authors = authorLines(form.authors.value)
	if (form.genre.apply) changes.genre = form.genre.value as BookChanges['genre']
	if (form.series.apply) changes.series = form.series.value.trim()
	return changes
}

export const buildBooksChange = (
	ids: string[],
	form: EditForm,
): BookEditRequest | undefined => {
	if (ids.length === 0 || ids.length > maxBookEditIds) return undefined
	const changes = ticked(form, ids.length === 1)
	if (Object.keys(changes).length === 0) return undefined
	return { kind: 'books', ids, changes }
}
