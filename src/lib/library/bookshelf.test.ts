import { describe, expect, test, vi } from 'vite-plus/test'

import {
	filterBooks,
	formatReadAt,
	formatUploadDay,
	groupBooks,
	groupBooksByUploadDate,
	latestReadBook,
	pickRandomBooks,
	selectHistoryEntries,
	selectNewestBooks,
	selectRelatedSeries,
	seriesAuthors,
	sortBooks,
} from './bookshelf'
import type { CloudBook } from './types'

const books: CloudBook[] = [
	{
		id: 'a',
		name: '星の旅 10.epub',
		format: 'epub',
		size: 1,
		series: '星の旅',
		uploadedAt: '2025-01-01T00:00:00Z',
	},
	{
		id: 'b',
		name: '星の旅 2.epub',
		format: 'epub',
		size: 1,
		series: '星の旅',
		uploadedAt: '2025-02-01T00:00:00Z',
	},
	{ id: 'c', name: 'ＡＢＣ.zip', format: 'zip', size: 1, series: '海の話' },
	{
		id: 'd',
		name: 'シリーズ未設定.epub',
		format: 'epub',
		size: 1,
		series: 'シリーズ未設定',
	},
	{ id: 'e', name: '独立.epub', format: 'epub', size: 1 },
]

describe('bookshelf helpers', () => {
	test('intersects query, format and genre, treating missing or unsupported genres as unclassified', () => {
		const genred: CloudBook[] = [
			{
				id: 'n1',
				name: '星の旅 1.epub',
				format: 'epub',
				size: 1,
				series: '星の旅',
				genre: 'novel',
			},
			{
				id: 'n2',
				name: '星の旅 2.zip',
				format: 'zip',
				size: 1,
				series: '星の旅',
				genre: 'novel',
			},
			{
				id: 'p1',
				name: '星の図鑑.epub',
				format: 'epub',
				size: 1,
				genre: 'practical',
			},
			{ id: 'u1', name: '星の子.epub', format: 'epub', size: 1 },
			{
				id: 'u2',
				name: '星の欠片.epub',
				format: 'epub',
				size: 1,
				genre: 'poetry' as unknown as CloudBook['genre'],
			},
		]
		const ids = (filters: Parameters<typeof filterBooks>[1]) =>
			filterBooks(genred, filters).map(({ id }) => id)

		expect(ids({ query: '星', format: 'all', genre: 'novel' })).toEqual([
			'n1',
			'n2',
		])
		expect(ids({ query: '星', format: 'epub', genre: 'novel' })).toEqual(['n1'])
		expect(ids({ query: '', format: 'all', genre: 'unclassified' })).toEqual([
			'u1',
			'u2',
		])
		expect(ids({ query: '', format: 'all', genre: 'all' })).toEqual([
			'n1',
			'n2',
			'p1',
			'u1',
			'u2',
		])
	})

	test('filters with normalized AND search terms across title and series combined with format', () => {
		expect(filterBooks(books, { query: '  星   ２ ', format: 'epub' })).toEqual(
			[books[1]],
		)
		expect(filterBooks(books, { query: '  ＡＢＣ ', format: 'zip' })).toEqual([
			books[2],
		])
		expect(filterBooks(books, { query: '   ', format: 'all' })).toEqual(books)
	})

	test('matches primary and coauthor names with title terms on the same book', () => {
		const authored: CloudBook[] = [
			{
				id: 'au1',
				name: '夏の手紙.epub',
				format: 'epub',
				size: 1,
				author: '山田 太郎',
			},
			{
				id: 'au2',
				name: '冬の手紙.epub',
				format: 'epub',
				size: 1,
				author: '村上 花',
				authors: ['Hanako Sato', '鈴木 一郎'],
			},
			{ id: 'au3', name: '夏の旅.epub', format: 'epub', size: 1 },
		]
		const ids = (query: string) =>
			filterBooks(authored, { query, format: 'all' }).map(({ id }) => id)

		expect(ids('山田')).toEqual(['au1'])
		expect(ids('手紙 村上 ｓａｔｏ 鈴木')).toEqual(['au2'])
		expect(ids('夏 sato')).toEqual([])
	})

	test('sorts series naturally and newest dates first with missing dates last without mutation', () => {
		const input = [...books]
		expect(sortBooks(input, 'series').map(({ id }) => id)).toEqual([
			'd',
			'c',
			'b',
			'a',
			'e',
		])
		expect(sortBooks(input, 'newest').map(({ id }) => id)).toEqual([
			'b',
			'a',
			'c',
			'd',
			'e',
		])
		expect(sortBooks(input, 'title').map(({ id }) => id)).toEqual([
			'c',
			'd',
			'b',
			'a',
			'e',
		])
		expect(input).toEqual(books)
	})

	test('breaks equal and missing-date newest ties by title and id', () => {
		const tiedBooks: CloudBook[] = [
			{
				id: 'z',
				name: '同じ題名.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-03-01T00:00:00Z',
			},
			{
				id: 'a',
				name: '同じ題名.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-03-01T00:00:00Z',
			},
			{ id: 'missing-z', name: 'B title.epub', format: 'epub', size: 1 },
			{ id: 'missing-a', name: 'A title.epub', format: 'epub', size: 1 },
		]

		expect(sortBooks(tiedBooks, 'newest').map(({ id }) => id)).toEqual([
			'a',
			'z',
			'missing-a',
			'missing-z',
		])
	})

	test('selects only the newest few books while resolving cutoff ties by title', () => {
		const tiedBooks: CloudBook[] = [
			{
				id: 'old',
				name: 'old.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-01-01T00:00:00Z',
			},
			{
				id: 'tie-z',
				name: 'B.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-03-01T00:00:00Z',
			},
			{
				id: 'tie-a',
				name: 'A.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-03-01T00:00:00Z',
			},
			{
				id: 'new',
				name: 'new.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-04-01T00:00:00Z',
			},
			{ id: 'missing', name: 'missing.epub', format: 'epub', size: 1 },
		]

		expect(selectNewestBooks(tiedBooks, 2).map(({ id }) => id)).toEqual([
			'new',
			'tie-a',
		])
		expect(selectNewestBooks(tiedBooks, 3).map(({ id }) => id)).toEqual([
			'new',
			'tie-a',
			'tie-z',
		])
		expect(selectNewestBooks(tiedBooks, 0)).toEqual([])
	})

	test('combines series and standalone books by latest read time without a limit', () => {
		const recency = { b: 30, c: 20, e: 10 }
		const entries = selectHistoryEntries(books, recency)
		expect(entries.map((entry) => entry.kind)).toEqual([
			'series',
			'series',
			'book',
		])
		const [series, secondSeries, standalone] = entries
		if (
			series?.kind !== 'series' ||
			secondSeries?.kind !== 'series' ||
			standalone?.kind !== 'book'
		)
			throw new Error('unexpected history entry kinds')
		expect(series.series).toBe('星の旅')
		expect(series.books.map(({ id }) => id)).toEqual(['b', 'a'])
		expect(series.representative.id).toBe('b')
		expect(series.readAt).toBe(30)
		expect(secondSeries.series).toBe('海の話')
		expect(secondSeries.books.map(({ id }) => id)).toEqual(['c'])
		expect(secondSeries.representative.id).toBe('c')
		expect(secondSeries.readAt).toBe(20)
		expect(standalone.book.id).toBe('e')
		expect(standalone.readAt).toBe(10)
	})

	test('excludes unread series while keeping every read entry beyond eight', () => {
		const many = Array.from({ length: 12 }, (_, index) => ({
			id: `solo-${index}`,
			name: `読み切り ${index}.epub`,
			format: 'epub' as const,
			size: 1,
		}))
		const recency = Object.fromEntries([
			...many.map(({ id }, index) => [id, index + 1] as const),
			['d', 0],
			['b', -1],
		])
		const entries = selectHistoryEntries([...books, ...many], recency)
		expect(entries).toHaveLength(12)
		expect(entries[0]).toMatchObject({ kind: 'book', readAt: 12 })
		expect(entries[entries.length - 1]).toMatchObject({
			kind: 'book',
			readAt: 1,
		})
		expect(
			entries.every(
				(entry) =>
					entry.kind !== 'series' ||
					(entry.series !== '星の旅' && entry.series !== 'シリーズ未設定'),
			),
		).toBe(true)
		expect(selectHistoryEntries(books, {})).toEqual([])
	})

	test('prefers the latest read volume within a series with stable ties', () => {
		const volumes: CloudBook[] = [
			{ id: 's1', name: 'B.epub', format: 'epub', size: 1, series: '連作' },
			{ id: 's2', name: 'A.epub', format: 'epub', size: 1, series: '連作' },
		]
		const latest = selectHistoryEntries(volumes, { s1: 10, s2: 50 })
		expect(latest).toHaveLength(1)
		if (latest[0]?.kind !== 'series')
			throw new Error('unexpected history entry kind')
		expect(latest[0].series).toBe('連作')
		expect(latest[0].representative.id).toBe('s2')
		expect(latest[0].readAt).toBe(50)
		const tiedSameSeries = selectHistoryEntries(volumes, { s1: 50, s2: 50 })
		expect(tiedSameSeries).toHaveLength(1)
		if (tiedSameSeries[0]?.kind !== 'series')
			throw new Error('unexpected history entry kind')
		expect(tiedSameSeries[0].representative.id).toBe('s1')
		const sameTime: CloudBook[] = [
			{ id: 'a-t', name: 'A.epub', format: 'epub', size: 1, series: '同刻' },
			{ id: 'm-t', name: 'B.epub', format: 'epub', size: 1, series: '同刻' },
		]
		const tied = selectHistoryEntries(sameTime, { 'a-t': 50, 'm-t': 50 })
		expect(tied).toHaveLength(1)
		if (tied[0]?.kind !== 'series')
			throw new Error('unexpected history entry kind')
		expect(tied[0].representative.id).toBe('a-t')
		expect(tied[0].readAt).toBe(50)
	})

	test('breaks read-time ties by name and id for stable mixed ordering', () => {
		const tied: CloudBook[] = [
			{ id: 'z', name: '同じ題名.epub', format: 'epub', size: 1 },
			{ id: 'a', name: '同じ題名.epub', format: 'epub', size: 1 },
		]
		const entries = selectHistoryEntries(tied, { z: 5, a: 5 })
		expect(
			entries.map((entry) =>
				entry.kind === 'book' ? entry.book.id : entry.series,
			),
		).toEqual(['a', 'z'])
	})

	test('picks the latest read volume of a series, ignoring other series and unread volumes', () => {
		const series = books.slice(0, 2)
		expect(latestReadBook(series, { a: 50, b: 50 })?.book.id).toBe('a')
		expect(latestReadBook(series, { a: 10, b: 60 })).toMatchObject({
			book: { id: 'b' },
			readAt: 60,
		})
		expect(latestReadBook(series, { a: 0, c: 99 })).toBeUndefined()
		expect(latestReadBook(series, {})).toBeUndefined()
	})

	test('formats only the Japanese read date and rejects invalid input', () => {
		const timestamp = new Date(2026, 4, 1, 12, 30).getTime()
		expect(formatReadAt(timestamp)).toBe('2026/05/01')
		expect(formatReadAt(0)).toBe('')
		expect(formatReadAt(-1)).toBe('')
		expect(formatReadAt(Number.NaN)).toBe('')
		expect(formatReadAt(Number.MAX_SAFE_INTEGER)).toBe('')
	})

	test('groups newest uploads by day with unknown days last without mutation', () => {
		const dated: CloudBook[] = [
			{
				id: 'x',
				name: '朝.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-02-01T09:00:00Z',
			},
			{
				id: 'y',
				name: '夜.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-02-01T21:00:00Z',
			},
			{
				id: 'z',
				name: '旧.epub',
				format: 'epub',
				size: 1,
				uploadedAt: '2025-01-01T00:00:00Z',
			},
			{ id: 'w', name: '不明.epub', format: 'epub', size: 1 },
		]
		const input = [...dated].reverse()
		expect(
			groupBooksByUploadDate(input).map(({ date, books: group }) => [
				date,
				group.map(({ id }) => id),
			]),
		).toEqual([
			['2025-02-01', ['y', 'x']],
			['2025-01-01', ['z']],
			[undefined, ['w']],
		])
		expect(input.map(({ id }) => id)).toEqual(['w', 'z', 'y', 'x'])
	})

	test('formats upload day headings without timezone shifts', () => {
		expect(formatUploadDay('2025-02-01')).toBe('2025年2月1日')
		expect(formatUploadDay('not-a-day')).toBe('not-a-day')
	})

	test('groups unassigned books separately from a real series with the same display label', () => {
		const groups = groupBooks([books[4], books[3], books[1], books[0]])
		expect(
			groups.map(({ series, books: group }) => [
				series,
				group.map(({ id }) => id),
			]),
		).toEqual([
			['シリーズ未設定', ['d']],
			['星の旅', ['b', 'a']],
			[undefined, ['e']],
		])
	})

	test('groups series in reading order with title-ordered volumes and unassigned books last', () => {
		const shelf: CloudBook[] = [
			{ id: 'solo', name: '単独.epub', format: 'epub', size: 1 },
			{
				id: 'z1',
				name: 'Zeta 1.epub',
				format: 'epub',
				size: 1,
				series: 'Zeta',
				seriesKana: 'ろーた',
			},
			{
				id: 'r2',
				name: 'ルリ 2.epub',
				format: 'epub',
				size: 1,
				series: 'ルリドラゴン',
				seriesKana: 'るりどらごん',
			},
			{
				id: 'x1',
				name: '外伝.epub',
				format: 'epub',
				size: 1,
				series: 'ルリドラゴン外伝',
				seriesKana: 'るりどらごん',
			},
			{
				id: 'r1',
				name: 'ルリ 1.epub',
				format: 'epub',
				size: 1,
				series: 'ルリドラゴン',
				seriesKana: 'るりどらごん',
			},
		]
		expect(
			groupBooks(shelf).map(({ series, books: group }) => [
				series,
				group.map(({ id }) => id),
			]),
		).toEqual([
			['ルリドラゴン', ['r1', 'r2']],
			['ルリドラゴン外伝', ['x1']],
			['Zeta', ['z1']],
			[undefined, ['solo']],
		])
	})

	test('sorts titles by reading when set, then by name and id for equal readings', () => {
		const read: CloudBook[] = [
			{
				id: 'hoshi-2',
				name: '星の旅 2.epub',
				nameKana: 'ほしのたび 02',
				format: 'epub',
				size: 1,
			},
			{
				id: 'akai',
				name: '赤い月.epub',
				nameKana: 'あかいつき',
				format: 'epub',
				size: 1,
			},
			{ id: 'sakura', name: 'さくら.epub', format: 'epub', size: 1 },
			{
				id: 'hoshi-1',
				name: '星の旅 1.epub',
				nameKana: 'ほしのたび 01',
				format: 'epub',
				size: 1,
			},
		]
		expect(sortBooks(read, 'title').map(({ id }) => id)).toEqual([
			'akai',
			'sakura',
			'hoshi-1',
			'hoshi-2',
		])
		const sameReading: CloudBook[] = [
			{
				id: 'z',
				name: '同字 2.epub',
				nameKana: 'おなじ',
				format: 'epub',
				size: 1,
			},
			{
				id: 'b',
				name: '同字 1.epub',
				nameKana: 'おなじ',
				format: 'epub',
				size: 1,
			},
			{
				id: 'a',
				name: '同字 1.epub',
				nameKana: 'おなじ',
				format: 'epub',
				size: 1,
			},
		]
		expect(sortBooks(sameReading, 'title').map(({ id }) => id)).toEqual([
			'a',
			'b',
			'z',
		])
	})

	test('sorts series by reading while keeping same-reading series apart and unassigned books last', () => {
		const shelf: CloudBook[] = [
			{ id: 'solo', name: '単独.epub', format: 'epub', size: 1 },
			{
				id: 'z1',
				name: 'Zeta 1.epub',
				format: 'epub',
				size: 1,
				series: 'Zeta',
				seriesKana: 'ろーた',
			},
			{
				id: 'r2',
				name: 'ルリ 2.epub',
				format: 'epub',
				size: 1,
				series: 'ルリドラゴン',
				seriesKana: 'るりどらごん',
			},
			{
				id: 'x1',
				name: '外伝.epub',
				format: 'epub',
				size: 1,
				series: 'ルリドラゴン外伝',
				seriesKana: 'るりどらごん',
			},
			{
				id: 'r1',
				name: 'ルリ 1.epub',
				format: 'epub',
				size: 1,
				series: 'ルリドラゴン',
				seriesKana: 'るりどらごん',
			},
		]
		expect(sortBooks(shelf, 'series').map(({ id }) => id)).toEqual([
			'r1',
			'r2',
			'x1',
			'z1',
			'solo',
		])
	})

	test('filters by hiragana readings of the name and series', () => {
		const read: CloudBook[] = [
			{
				id: 'k1',
				name: '星の旅 1.epub',
				nameKana: 'ほしのたび 01',
				format: 'epub',
				size: 1,
			},
			{
				id: 'k2',
				name: '赤い月.epub',
				series: '赤い月',
				seriesKana: 'あかいつき',
				format: 'epub',
				size: 1,
			},
			{ id: 'k3', name: '海.epub', format: 'epub', size: 1 },
		]
		expect(
			filterBooks(read, { query: 'ほしの', format: 'all' }).map(({ id }) => id),
		).toEqual(['k1'])
		expect(
			filterBooks(read, { query: 'あかい', format: 'all' }).map(({ id }) => id),
		).toEqual(['k2'])
	})
})

describe('same-author series', () => {
	const volume = (
		id: string,
		series: string | undefined,
		author: string | undefined,
	): CloudBook => ({
		id,
		name: `${id}.epub`,
		format: 'epub',
		size: 1,
		series,
		author,
	})

	test('lists each other named series once when any volume shares a valid author', () => {
		const shelf = [
			volume('1', 'Current', ' 星野 文 '),
			volume('2', 'Current', '別の著者'),
			volume('3', 'Alpha 10', '別の著者'),
			volume('4', 'Alpha 10', '星野 文'),
			volume('5', 'Alpha 2', '星野 文'),
			volume('6', 'Other', '星野'),
		]
		const authors = seriesAuthors(shelf.slice(0, 2))
		expect(selectRelatedSeries(shelf, 'Current', authors)).toEqual([
			{ series: 'Alpha 2', book: shelf[4] },
			{ series: 'Alpha 10', book: shelf[2] },
		])
	})

	test('represents each related series with its first matching volume in title order', () => {
		const shelf = [
			volume('9', 'Zeta', '星野 文'),
			volume('2', 'Zeta', '星野 文'),
			volume('1', 'Zeta', '別の著者'),
		]
		const [entry] = selectRelatedSeries(shelf, 'Current', ['星野 文'])
		expect(entry?.series).toBe('Zeta')
		expect(entry?.book.id).toBe('2')
	})

	test('orders equally-read related series by representative title', () => {
		const shelf = [
			volume('2', 'Alpha', '星野 文'),
			volume('1', 'alpha', '星野 文'),
		]
		expect(selectRelatedSeries(shelf, 'Current', ['星野 文'])).toEqual([
			{ series: 'alpha', book: shelf[1] },
			{ series: 'Alpha', book: shelf[0] },
		])
	})

	test('matches a series through a coauthor that is not the first author', () => {
		const shelf = [
			{ ...volume('1', 'Current', '星野 文'), authors: ['共同 著者'] },
			{ ...volume('2', 'Alpha', 'ほかの人'), authors: ['共同 著者'] },
			volume('3', 'Beta', '共同 著者 '),
		]
		const authors = seriesAuthors(shelf.slice(0, 1))
		expect(authors).toEqual(['星野 文', '共同 著者'])
		expect(selectRelatedSeries(shelf, 'Current', authors)).toEqual([
			{ series: 'Alpha', book: shelf[1] },
			{ series: 'Beta', book: shelf[2] },
		])
	})

	test('ignores unassigned volumes, the current series and nonmatching authors', () => {
		const shelf = [
			volume('1', 'Current', 'Author'),
			volume('2', undefined, 'Author'),
			volume('3', 'Current', 'Author'),
			volume('4', 'Lower', 'author'),
			volume('5', 'Blank', '   '),
			volume('6', 'Control', 'Author\u0007'),
		]
		expect(selectRelatedSeries(shelf, 'Current', ['Author'])).toEqual([])
	})

	test('collects valid authors in first-seen order without duplicates', () => {
		const shelf = [
			{ ...volume('1', 'Current', ' 星野 文 '), authors: ['A', '星野 文'] },
			volume('2', 'Current', undefined),
			volume('3', 'Current', ''),
			volume('4', 'Current', 'A'),
			{
				...volume('5', 'Current', '星野 文'),
				authors: ['B', 'A'],
			},
		]
		expect(seriesAuthors(shelf)).toEqual(['星野 文', 'A', 'B'])
	})

	test('returns nothing without a named series or authors', () => {
		const shelf = [volume('1', 'Current', 'Author'), volume('2', 'Other', 'B')]
		expect(selectRelatedSeries(shelf, undefined, ['Author'])).toEqual([])
		expect(selectRelatedSeries(shelf, 'Current', [])).toEqual([])
	})

	test('picks distinct books up to the requested count', () => {
		const alwaysFirst = () => 0
		expect(
			pickRandomBooks(books, 3, alwaysFirst).map((book) => book.id),
		).toEqual(['a', 'b', 'c'])
		expect(pickRandomBooks(books, 99, alwaysFirst)).toHaveLength(books.length)
		expect(pickRandomBooks([], 5, alwaysFirst)).toEqual([])
		expect(pickRandomBooks(books, 0, alwaysFirst)).toEqual([])
		expect(pickRandomBooks(books, -1, alwaysFirst)).toEqual([])
	})

	test('picks the trailing book when the index is at the upper bound', () => {
		const alwaysLast = (upper: number) => upper - 1
		expect(
			pickRandomBooks(books, 2, alwaysLast).map((book) => book.id),
		).toEqual(['e', 'd'])
	})

	test('redraws a crypto value at the modulo bias boundary before picking', () => {
		const spy = vi.spyOn(globalThis.crypto, 'getRandomValues')
		try {
			spy.mockImplementationOnce((array) => {
				;(array as Uint32Array)[0] = 0xffffffff
				return array
			})
			spy.mockImplementationOnce((array) => {
				;(array as Uint32Array)[0] = 4
				return array
			})
			expect(pickRandomBooks(books, 1).map((book) => book.id)).toEqual(['e'])
			expect(spy).toHaveBeenCalledTimes(2)
		} finally {
			spy.mockRestore()
		}
	})

	test('filters reading statuses only when statuses are available', () => {
		const statuses = { a: 'finished' as const, b: 'reading' as const }
		const ids = (
			status: 'unread' | 'reading' | 'finished',
			withStatuses = true,
		) =>
			filterBooks(books, {
				query: '',
				format: 'all',
				status,
				...(withStatuses ? { statuses } : {}),
			}).map(({ id }) => id)

		expect(ids('unread')).toEqual(['c', 'd', 'e'])
		expect(ids('finished')).toEqual(['a'])
		expect(ids('reading')).toEqual(['b'])
		expect(ids('finished', false)).toEqual(['a', 'b', 'c', 'd', 'e'])
	})
})
