import { integer, primaryKey, sqliteTable, text } from 'void/schema-d1'

export const readingPositions = sqliteTable(
	'reading_positions',
	{
		userId: text('user_id').notNull(),
		bookId: text('book_id').notNull(),
		cfi: text('cfi').notNull(),
		revision: integer('revision').notNull(),
		mutationId: text('mutation_id').notNull(),
		updatedAt: integer('updated_at').notNull().default(0),
	},
	(table) => [primaryKey({ columns: [table.userId, table.bookId] })],
)

export const readLater = sqliteTable(
	'read_later',
	{
		userId: text('user_id').notNull(),
		bookId: text('book_id').notNull(),
		savedAt: integer('saved_at').notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.bookId] })],
)

export const readingStatuses = sqliteTable(
	'reading_statuses',
	{
		userId: text('user_id').notNull(),
		bookId: text('book_id').notNull(),
		status: text('status').notNull(),
		updatedAt: integer('updated_at').notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.bookId] })],
)

export const libraryBookEdits = sqliteTable('library_book_edits', {
	bookId: text('book_id').primaryKey(),
	changes: text('changes').notNull(),
})

export const libraryEditState = sqliteTable('library_edit_state', {
	id: integer('id').primaryKey(),
	revision: text('revision').notNull(),
})

export const readLaterSeries = sqliteTable(
	'read_later_series',
	{
		userId: text('user_id').notNull(),
		series: text('series').notNull(),
		savedAt: integer('saved_at').notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.series] })],
)
