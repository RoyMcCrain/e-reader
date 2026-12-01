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

	test('allows a full file name only for exactly one book and trims it', () => {
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a],
				changes: { name: '  新しい名前.epub  ' },
			}),
		).toEqual({
			kind: 'books',
			ids: [a],
			changes: { name: '新しい名前.epub' },
		})
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a, b],
				changes: { name: '新しい名前.epub' },
			}),
		).toBeUndefined()
	})

	test('rejects file names with path separators, control bytes, overlong or blank bases', () => {
		const rejected = [
			'a/b.epub',
			'a\\b.epub',
			'a\u0007.epub',
			`${'長'.repeat(241)}.epub`,
			'',
			'   ',
			'.epub',
			'  .zip ',
		]
		for (const name of rejected)
			expect(
				parseBookEditRequest({ kind: 'books', ids: [a], changes: { name } }),
				JSON.stringify(name),
			).toBeUndefined()
	})

	test('rejects unknown fields, empty changes, bad ids and duplicate ids', () => {
		const rejected: unknown[] = [
			{ kind: 'books', ids: [a], changes: {}, name: 'x.epub' },
			{ kind: 'books', ids: [a], changes: { title: 'x' } },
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

	test('rejects invalid series, authors and names instead of dropping them', () => {
		const rejected = [
			{ series: '.' },
			{ series: ' .. ' },
			{ series: 'bad\nname' },
			{ series: 42 },
			{ authors: ['星野 文', ''] },
			{ authors: ['bad\u0007'] },
			{ authors: Array.from({ length: 21 }, (_, index) => `作者${index}`) },
			{ authors: 'star' },
			{ name: `${'長'.repeat(241)}.epub` },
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

describe('parseBookEditRequest boundaries', () => {
	test('rejects inherited names and array-like authors without throwing', () => {
		const inherited: unknown = JSON.parse('{"hasOwnProperty":"x"}')
		const rejected: unknown[] = [
			{ kind: 'books', ids: [a], changes: inherited },
			{ kind: 'books', ids: [a], changes: { authors: 'a' } },
			{
				kind: 'books',
				ids: [a],
				changes: JSON.parse(
					'{"name":"X.epub","hasOwnProperty":"x"}',
				) as unknown,
			},
			{ kind: 'rename-series', from: '旧', to: 42 },
		]
		for (const value of rejected)
			expect(parseBookEditRequest(value), JSON.stringify(value)).toBeUndefined()
	})

	test('de-duplicates authors in first-seen order and accepts 240 characters', () => {
		const longName = '長'.repeat(240)
		expect(
			parseBookEditRequest({
				kind: 'books',
				ids: [a],
				changes: {
					authors: ['佐藤 凛', ' 星野 文 ', '佐藤 凛'],
					series: longName,
				},
			}),
		).toEqual({
			kind: 'books',
			ids: [a],
			changes: { authors: ['佐藤 凛', '星野 文'], series: longName },
		})
	})

	test('rejects 241 characters and dot series names in rename requests', () => {
		expect(
			parseBookEditRequest({
				kind: 'rename-series',
				from: '旧',
				to: '長'.repeat(241),
			}),
		).toBeUndefined()
		expect(
			parseBookEditRequest({ kind: 'rename-series', from: '旧', to: '.' }),
		).toBeUndefined()
	})
})
