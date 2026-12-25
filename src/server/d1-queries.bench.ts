import { readFile, readdir } from 'node:fs/promises'

import type { D1Database } from '@cloudflare/workers-types'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, test } from 'vite-plus/test'

import { readEditSnapshot } from '#server/library-edits.ts'

const users = 20
const booksPerUser = 2000
const seriesPerUser = 50
const editedBooks = 5000
const target = 'user-1'

const miniflare = new Miniflare({
	workers: [
		{
			config: {
				name: 'bench',
				compatibilityDate: '2026-11-14',
				manifest: {
					mainModule: 'index.js',
					modulesRoot: process.cwd(),
					modules: {
						'index.js': {
							type: 'esm',
							contents: 'export default {fetch(){return new Response("ok")}}',
						},
					},
				},
				env: { DB: { type: 'd1', name: 'bench' } },
			},
		},
	],
})

let db: Awaited<ReturnType<typeof miniflare.getD1Database>>

// Users and books are generated in SQL so the seed runs as a few statements.
const grid = `WITH RECURSIVE u(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM u WHERE n < ?1),
b(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM b WHERE i < ?2)`

const seedStatements = () => [
	db
		.prepare(
			`${grid}
INSERT INTO reading_positions (user_id, book_id, cfi, revision, mutation_id, updated_at)
SELECT 'user-' || u.n, printf('%064x', b.i), 'epubcfi(/6/' || b.i || ')', 1,
	printf('%08x-0000-4000-8000-%012x', b.i, u.n), 1700000000 + (u.n * 7919 + b.i * 37) % 100000
FROM u, b`,
		)
		.bind(users, booksPerUser),
	db
		.prepare(
			`${grid}
INSERT INTO reading_statuses (user_id, book_id, status, updated_at)
SELECT 'user-' || u.n, printf('%064x', b.i),
	CASE b.i % 3 WHEN 0 THEN 'unread' WHEN 1 THEN 'reading' ELSE 'finished' END,
	1700000000 + (u.n * 7919 + b.i * 37) % 100000
FROM u, b`,
		)
		.bind(users, booksPerUser),
	db
		.prepare(
			`${grid}
INSERT INTO read_later (user_id, book_id, saved_at)
SELECT 'user-' || u.n, printf('%064x', b.i), 1700000000 + (u.n * 104729 + b.i * 13) % 100000
FROM u, b WHERE b.i % 2 = 0`,
		)
		.bind(users, booksPerUser),
	db
		.prepare(
			`WITH RECURSIVE u(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM u WHERE n < ?1),
s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < ${seriesPerUser})
INSERT INTO read_later_series (user_id, series, saved_at)
SELECT 'user-' || u.n, 'series-' || s.i, 1700000000 + (u.n * 104729 + s.i * 17) % 100000
FROM u, s`,
		)
		.bind(users),
	db
		.prepare(
			`WITH RECURSIVE e(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM e WHERE i < ?1)
INSERT INTO library_book_edits (book_id, changes)
SELECT printf('%064x', i), '{"series":"series-' || (i % ${seriesPerUser} + 1) || '"}'
FROM e`,
		)
		.bind(editedBooks),
]

const migrationFiles = async () =>
	(await readdir('db/migrations'))
		.filter((name) => name.endsWith('.sql'))
		.sort()

const applyMigrations = async () => {
	for (const migration of await migrationFiles())
		await db.prepare(await readFile(`db/migrations/${migration}`, 'utf8')).run()
}

const run = (sql: string, params: unknown[]) =>
	db
		.prepare(sql)
		.bind(...params)
		.all()

// Prints one line per query with the plan and rows_read; timing comes from tinybench.
const report = async (label: string, sql: string, params: unknown[]) => {
	const plan = await db
		.prepare(`EXPLAIN QUERY PLAN ${sql}`)
		.bind(...params)
		.all<{ detail: string }>()
	const result = await run(sql, params)
	const details = plan.results.map((row) => row.detail).join('; ')
	console.log(
		`${label} | rows_read=${result.meta.rows_read} | rows=${result.results.length} | plan: ${details}`,
	)
	return result
}

beforeAll(async () => {
	db = await miniflare.getD1Database('DB')
	await applyMigrations()
	await db.batch(seedStatements())
}, 60_000)

afterAll(() => miniflare.dispose())

const positionsList =
	'SELECT book_id AS bookId, updated_at AS updatedAt FROM reading_positions WHERE user_id = ? ORDER BY updated_at DESC, book_id'
const positionSelect =
	'SELECT cfi, revision, mutation_id AS mutationId, updated_at AS updatedAt FROM reading_positions WHERE user_id = ? AND book_id = ?'
const statusesList =
	"SELECT book_id AS bookId, status, updated_at AS updatedAt FROM reading_statuses WHERE user_id = ? AND status != 'unread' ORDER BY updated_at DESC, book_id"
const bookSavesList =
	'SELECT book_id AS bookId, saved_at AS savedAt FROM read_later WHERE user_id = ? ORDER BY saved_at DESC, book_id'
const seriesSavesList =
	'SELECT series, saved_at AS savedAt FROM read_later_series WHERE user_id = ? ORDER BY saved_at DESC, series'
const seriesRenameRead =
	'SELECT user_id, saved_at FROM read_later_series WHERE series = ?'

test('reading positions', async ({ bench }) => {
	const list = await report('reading_positions list', positionsList, [target])
	expect(list.results).toHaveLength(booksPerUser)
	await bench('reading_positions list', () =>
		run(positionsList, [target])).run()

	const single = await report('reading_positions select', positionSelect, [
		target,
		'0'.repeat(63) + '1',
	])
	expect(single.results).toHaveLength(1)
	await bench('reading_positions select', () =>
		run(positionSelect, [target, '0'.repeat(63) + '1'])).run()
})

test('reading statuses', async ({ bench }) => {
	const list = await report('reading_statuses list', statusesList, [target])
	expect(list.results.length).toBeGreaterThan(0)
	await bench('reading_statuses list', () => run(statusesList, [target])).run()
})

test('read later', async ({ bench }) => {
	const books = await report('read_later list', bookSavesList, [target])
	expect(books.results).toHaveLength(booksPerUser / 2)
	await bench('read_later list', () => run(bookSavesList, [target])).run()

	const series = await report('read_later_series list', seriesSavesList, [
		target,
	])
	expect(series.results).toHaveLength(seriesPerUser)
	await bench('read_later_series list', () =>
		run(seriesSavesList, [target])).run()
})

test('library edit snapshot', async ({ bench }) => {
	await report(
		'edit_state select',
		'SELECT revision FROM library_edit_state WHERE id = 1',
		[],
	)
	const edits = await report(
		'library_book_edits select',
		'SELECT book_id AS bookId, changes FROM library_book_edits',
		[],
	)
	expect(edits.results).toHaveLength(editedBooks)
	await bench('readEditSnapshot', () =>
		readEditSnapshot(db as unknown as D1Database)).run()
})

test('series rename read side', async ({ bench }) => {
	const rows = await report('series_rename read', seriesRenameRead, [
		'series-1',
	])
	expect(rows.results).toHaveLength(users)
	await bench('series_rename read', () =>
		run(seriesRenameRead, ['series-1'])).run()
})
