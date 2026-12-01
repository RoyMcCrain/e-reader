import { describe, expect, test } from 'vite-plus/test'

import {
	buildBooksChange,
	buildCurrentBookChange,
	currentBookValues,
	hasNoCurrentBookChange,
	checkedBooksChange,
	draftFor,
	editListLimit,
	emptyEditForm,
	genreChoices,
	toggleSelection,
	visibleEditRows,
} from './book-edit-form'
import { maxBookEditIds } from './book-edits'
import type { CloudBook } from './types'

const id = (index: number) => index.toString(16).padStart(64, '0')

describe('buildBooksChange', () => {
	test('sends only ticked fields and keeps an explicit empty value as a clear', () => {
		const form = {
			...emptyEditForm,
			genre: { apply: true, value: '' },
			series: { apply: true, value: '  星の旅  ' },
		}
		expect(buildBooksChange([id(1), id(2)], form, undefined)).toEqual({
			kind: 'books',
			ids: [id(1), id(2)],
			changes: { genre: '', series: '星の旅' },
		})
	})

	test('ignores an unticked field even when it holds text', () => {
		const form = {
			...emptyEditForm,
			genre: { apply: false, value: 'novel' },
		}
		expect(buildBooksChange([id(1)], form, undefined)).toBeUndefined()
	})

	test('takes one author per line and drops blank lines', () => {
		const form = {
			...emptyEditForm,
			authors: { apply: true, value: ' 星野 文 \n\n佐藤 凛\n' },
		}
		expect(buildBooksChange([id(1)], form, undefined)).toEqual({
			kind: 'books',
			ids: [id(1)],
			changes: { authors: ['星野 文', '佐藤 凛'] },
		})
	})

	test('applies a name only to a single book and keeps the format extension', () => {
		const form = {
			...emptyEditForm,
			name: { apply: true, value: ' 新しい名前 ' },
		}
		const zip: CloudBook = { id: id(1), name: '元.zip', format: 'zip', size: 1 }
		expect(buildBooksChange([id(1)], form, zip)).toEqual({
			kind: 'books',
			ids: [id(1)],
			changes: { name: '新しい名前.zip' },
		})
		expect(buildBooksChange([id(1), id(2)], form, undefined)).toBeUndefined()
	})

	test('rejects a blank name base instead of sending a bare extension', () => {
		const form = { ...emptyEditForm, name: { apply: true, value: '  ' } }
		const epub: CloudBook = {
			id: id(1),
			name: '元.epub',
			format: 'epub',
			size: 1,
		}
		expect(checkedBooksChange([id(1)], form, epub)).toBeUndefined()
	})

	test('only builds requests for a nonempty selection within the bulk limit', () => {
		const form = { ...emptyEditForm, genre: { apply: true, value: 'novel' } }
		const ids = Array.from({ length: maxBookEditIds }, (_, index) => id(index))
		expect(buildBooksChange([], form, undefined)).toBeUndefined()
		expect(buildBooksChange(ids, form, undefined)).toMatchObject({ ids })
		expect(
			buildBooksChange([...ids, id(maxBookEditIds)], form, undefined),
		).toBeUndefined()
	})
})

describe('visibleEditRows', () => {
	const book = (index: number): CloudBook => ({
		id: id(index),
		name: `本${index}.epub`,
		format: 'epub',
		size: 1,
	})
	const everything = Array.from({ length: 120 }, (_, index) => book(index))

	test('shows only the first page of matches and reports the overflow', () => {
		const result = visibleEditRows(everything, '', () => true)
		expect(result.rows).toHaveLength(editListLimit)
		expect(result.overflow).toBe(true)
		expect(result.total).toBe(120)
	})

	test('narrows the visible rows by the search text', () => {
		const result = visibleEditRows(everything, '5', (candidate) =>
			candidate.name.includes('5'),
		)
		expect(result.rows.every((row) => row.name.includes('5'))).toBe(true)
		expect(result.overflow).toBe(false)
	})
})

describe('toggleSelection', () => {
	test('adds and removes an id without mutating the previous set', () => {
		const before = new Set([id(1)])
		const added = toggleSelection(before, id(2))
		expect(added).toEqual(new Set([id(1), id(2)]))
		expect(before).toEqual(new Set([id(1)]))
		expect(toggleSelection(added, id(1))).toEqual(new Set([id(2)]))
	})
})

describe('draftFor', () => {
	test('shows the single book current values with every field unticked', () => {
		const book: CloudBook = {
			id: id(1),
			name: '元.epub',
			format: 'epub',
			size: 1,
			author: '星野 文',
			authors: ['佐藤 凛', '星野 文'],
			genre: 'novel',
			series: '星の旅',
		}
		expect(draftFor(book)).toEqual({
			name: { apply: false, value: '元' },
			authors: { apply: false, value: '星野 文\n佐藤 凛' },
			genre: { apply: false, value: 'novel' },
			series: { apply: false, value: '星の旅' },
		})
	})

	test('leaves an unset genre and series empty and prefills the name base without the extension', () => {
		const book: CloudBook = {
			id: id(2),
			name: '元.zip',
			format: 'zip',
			size: 1,
		}
		const draft = draftFor(book)
		expect(draft.name.value).toBe('元')
		expect(draft.genre.value).toBe('')
		expect(draft.series.value).toBe('')
	})

	test('starts empty when no single book is chosen', () => {
		expect(draftFor(undefined)).toEqual(emptyEditForm)
	})
})

describe('genreChoices', () => {
	test('lists unclassified as the empty value and omits the all filter', () => {
		expect(genreChoices).toEqual([
			{ value: 'manga', label: '漫画' },
			{ value: 'light-novel', label: 'ラノベ' },
			{ value: 'novel', label: '小説' },
			{ value: 'practical', label: '実用書' },
			{ value: '', label: '未分類' },
		])
	})
})

describe('buildCurrentBookChange', () => {
	const book: CloudBook = {
		id: id(1),
		name: '元.epub',
		format: 'epub',
		size: 1,
		author: '星野 文',
		series: '星の旅',
		genre: 'novel',
	}

	test('prefills the file name base without the extension', () => {
		expect(currentBookValues(book).name).toBe('元')
	})

	test('sends the full file name with the original extension when the base changes', () => {
		const values = { ...currentBookValues(book), name: '  新しい名前 ' }
		expect(buildCurrentBookChange(book, values)).toEqual({
			kind: 'books',
			ids: [id(1)],
			changes: { name: '新しい名前.epub' },
		})
	})

	test('sends nothing for an unchanged file name base', () => {
		expect(
			buildCurrentBookChange(book, currentBookValues(book)),
		).toBeUndefined()
		expect(hasNoCurrentBookChange(book, currentBookValues(book))).toBe(true)
	})

	test('treats a blank base as invalid rather than a clear', () => {
		const values = { ...currentBookValues(book), name: '   ' }
		expect(buildCurrentBookChange(book, values)).toBeUndefined()
		expect(hasNoCurrentBookChange(book, values)).toBe(false)
	})

	test('sends only the fields whose normalized value differs from the prefilled book', () => {
		const values = { ...currentBookValues(book), series: '  新しいシリーズ ' }
		expect(buildCurrentBookChange(book, values)).toEqual({
			kind: 'books',
			ids: [id(1)],
			changes: { series: '新しいシリーズ' },
		})
	})

	test('treats whitespace around unchanged prefilled values as no change', () => {
		const values = {
			...currentBookValues(book),
			name: ' 元 ',
			series: '星の旅 ',
		}
		expect(buildCurrentBookChange(book, values)).toBeUndefined()
	})

	test('clears an emptied genre and sends authors only when their lines change', () => {
		const values = {
			...currentBookValues(book),
			genre: '',
			authors: '星野 文\n佐藤 凛',
		}
		expect(buildCurrentBookChange(book, values)).toEqual({
			kind: 'books',
			ids: [id(1)],
			changes: { genre: '', authors: ['星野 文', '佐藤 凛'] },
		})
	})

	test('separates an invalid edit from an unchanged form', () => {
		const invalid = { ...currentBookValues(book), series: '..' }
		expect(buildCurrentBookChange(book, invalid)).toBeUndefined()
		expect(hasNoCurrentBookChange(book, invalid)).toBe(false)
		expect(hasNoCurrentBookChange(book, currentBookValues(book))).toBe(true)
	})

	test('ignores whitespace around stored author names', () => {
		const stored = { ...book, author: ' 星野 文 ' }
		expect(
			buildCurrentBookChange(stored, currentBookValues(stored)),
		).toBeUndefined()
	})
})
