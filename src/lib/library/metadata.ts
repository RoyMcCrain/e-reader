const singleLinePattern = /^[^\p{Cc}]{1,240}$/u
const timestampPattern =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/
const monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

const validSingleLine = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.trim() !== '' &&
	value.trim().length <= 240 &&
	singleLinePattern.test(value)

export const parseSeriesName = (value: unknown) =>
	validSingleLine(value) ? value : undefined

// The name is a URL path segment, so dot segments cannot be addressed.
export const parseReadLaterSeriesName = (value: unknown) => {
	const name = parseSeriesName(value)?.trim()
	return name === '.' || name === '..' ? undefined : name
}

export const parseAuthorName = (value: unknown) =>
	validSingleLine(value) ? value.trim() : undefined

// Reading aids are optional, so an invalid one is dropped without rejecting the book.
export const parseKana = (value: unknown) =>
	validSingleLine(value) ? value.trim() : undefined

export const parseAuthorList = (value: unknown) => {
	if (!Array.isArray(value)) return []
	return [
		...new Set(
			value.map(parseAuthorName).filter((author) => author !== undefined),
		),
	]
}

const validUploadedAt = (value: unknown) => {
	if (typeof value !== 'string') return false
	const match = timestampPattern.exec(value)
	if (!match) return false
	const year = Number(match[1])
	const month = Number(match[2])
	const day = Number(match[3])
	const hour = Number(match[4])
	const minute = Number(match[5])
	const second = Number(match[6])
	const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
	const maxDay = month === 2 && leap ? 29 : (monthDays[month - 1] ?? Number.NaN)
	return (
		month >= 1 &&
		month <= 12 &&
		day >= 1 &&
		day <= maxDay &&
		hour < 24 &&
		minute < 60 &&
		second < 60
	)
}

export const validBookMetadata = (book: Record<string, unknown>) =>
	(book.series === undefined || validSingleLine(book.series)) &&
	(book.uploadedAt === undefined || validUploadedAt(book.uploadedAt)) &&
	(book.hasCover === undefined || typeof book.hasCover === 'boolean')
