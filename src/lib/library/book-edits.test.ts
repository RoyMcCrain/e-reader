import { describe, expect, test } from 'vite-plus/test'

import { parseBookEditRequest } from './book-edits'

const a = 'a'.repeat(64)
const b = 'b'.repeat(64)

describe('parseBookEditRequest', () => {
	test('normalizes a multi-book change and keeps omitted fields out', () => {
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a, b],
				changes: { genre: 'novel', series: '  星の旅  ' },
			}),
		).toEqual({
			kind: 'books',
			ids: [a, b],
			changes: { genre: 'novel', series: '星の旅' },
		})
	})

	test('trims and de-duplicates authors, and keeps explicit clears', () => {
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a],
				changes: { authors: [' 星野 文 ', '星野 文', '佐藤 凛'] },
			}),
		).toEqual({
			kind: 'books',
			ids: [a],
			changes: { authors: ['星野 文', '佐藤 凛'] },
		})
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a, b],
				changes: { genre: '', series: '', authors: [] },
			}),
		).toEqual({
			kind: 'books',
			ids: [a, b],
			changes: { genre: '', series: '', authors: [] },
		})
	})

	test('allows a title only for exactly one book', () => {
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a],
				changes: { title: '  表示名  ' },
			}),
		).toEqual({ kind: 'books', ids: [a], changes: { title: '表示名' } })
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a, b],
				changes: { title: '表示名' },
			}),
		).toBeUndefined()
	})

	test('rejects unknown fields, empty changes, bad ids and duplicate ids', () => {
		const rejected: unknown[] = [
			{ kind: 'books', ids: [a], changes: {}, name: 'x.epub' },
			{ kind: 'books', ids: [a], changes: { name: 'x.epub' } },
			{ kind: 'books', ids: [a], changes: { constructor: 'x' } },
			{ kind: 'books', ids: [a], changes: { toString: 'x' } },
			{ kind: 'books', ids: [a], changes: { genre: 'poetry' } },
			{ kind: 'books', ids: [], changes: { genre: 'novel' } },
			{ kind: 'books', ids: [a, a], changes: { genre: 'novel' } },
			{ kind: 'books', ids: ['A'.repeat(64)], changes: { genre: 'novel' } },
			{ kind: 'books', ids: ['xyz'], changes: { genre: 'novel' } },
			{
				kind: 'books',
				ids: Array.from({ length: 1001 }, (_, index) =>
					index.toString(16).padStart(64, '0'),
				),
				changes: { genre: 'novel' },
			},
			{ kind: 'other', ids: [a], changes: { genre: 'novel' } },
			{ kind: 'books', ids: [a], changes: [] },
			null,
		]
		for (const value of rejected)
			expect(parseBookEditRequest(value), JSON.stringify(value)).toBeUndefined()
	})

	test('rejects invalid series, authors and titles instead of dropping them', () => {
		const rejected = [
			{ series: '.' },
			{ series: ' .. ' },
			{ series: 'bad\nname' },
			{ series: 42 },
			{ authors: ['星野 文', ''] },
			{ authors: ['bad\u0007'] },
			{ authors: Array.from({ length: 21 }, (_, index) => `作者${index}`) },
			{ authors: 'star' },
			{ title: 'x'.repeat(241) },
		]
		for (const changes of rejected)
			expect(
				parseBookEditRequest({ kind: 'books', ids: [a], changes }),
				JSON.stringify(changes),
			).toBeUndefined()
	})
})

describe('parseBookEditRequest rename-series', () => {
	test('trims both names and rejects same, dot, or missing names', () => {
		expect(
			parseBookEditRequest({
				kind: 'rename-series',
				from: ' 旧 ',
				to: ' 新 ',
			}),
		).toEqual({ kind: 'rename-series', from: '旧', to: '新' })
		expect(
			parseBookEditRequest({ kind: 'rename-series', from: '旧', to: '旧 ' }),
		).toBeUndefined()
		expect(
			parseBookEditRequest({ kind: 'rename-series', from: '旧', to: '..' }),
		).toBeUndefined()
		expect(
			parseBookEditRequest({ kind: 'rename-series', from: '旧', to: '' }),
		).toBeUndefined()
		expect(
			parseBookEditRequest({ kind: 'rename-series', from: '旧' }),
		).toBeUndefined()
	})
})
