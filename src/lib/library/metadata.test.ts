import { describe, expect, test } from 'vite-plus/test'

import {
	parseAuthorName,
	parseReadLaterSeriesName,
	parseSeriesName,
	validBookMetadata,
} from './metadata'

describe('parseSeriesName', () => {
	test('keeps exact series names including URL-sensitive punctuation', () => {
		expect(parseSeriesName('星の旅 A/B #?%')).toBe('星の旅 A/B #?%')
		expect(parseSeriesName('あ'.repeat(240))).toBe('あ'.repeat(240))
	})

	test('rejects missing, blank, control-character and overlong names', () => {
		expect(parseSeriesName(undefined)).toBeUndefined()
		expect(parseSeriesName(['星の旅'])).toBeUndefined()
		expect(parseSeriesName('  ')).toBeUndefined()
		expect(parseSeriesName('星\nの旅')).toBeUndefined()
		expect(parseSeriesName('あ'.repeat(241))).toBeUndefined()
	})
})

describe('parseReadLaterSeriesName', () => {
	test('uses the trimmed library name and rejects dot path segments', () => {
		expect(parseReadLaterSeriesName('  星の旅  ')).toBe('星の旅')
		expect(parseReadLaterSeriesName(' . ')).toBeUndefined()
		expect(parseReadLaterSeriesName('..')).toBeUndefined()
	})
})

describe('parseAuthorName', () => {
	test('trims a single-line author name', () => {
		expect(parseAuthorName('  星野 文  ')).toBe('星野 文')
	})

	test('rejects missing, blank, control-character and overlong names', () => {
		expect(parseAuthorName(undefined)).toBeUndefined()
		expect(parseAuthorName(['星野 文'])).toBeUndefined()
		expect(parseAuthorName('  ')).toBeUndefined()
		expect(parseAuthorName('星野\n文')).toBeUndefined()
		expect(parseAuthorName('星野 文\n')).toBeUndefined()
		expect(parseAuthorName('あ'.repeat(241))).toBeUndefined()
	})
})

describe('validBookMetadata uploadedAt', () => {
	test('accepts exact UTC timestamps at calendar boundaries', () => {
		for (const uploadedAt of [
			'2024-02-29T23:59:59.999Z',
			'2000-02-29T00:00:00Z',
			'0000-02-29T00:00:00.1Z',
			'2025-03-04T05:06:07.08Z',
		])
			expect(validBookMetadata({ uploadedAt })).toBe(true)
	})

	test('rejects impossible dates and times', () => {
		for (const uploadedAt of [
			'2023-02-29T00:00:00Z',
			'1900-02-29T00:00:00Z',
			'2025-04-31T00:00:00Z',
			'2025-00-01T00:00:00Z',
			'2025-13-01T00:00:00Z',
			'2025-01-00T00:00:00Z',
			'2025-01-32T00:00:00Z',
			'2025-01-01T24:00:00Z',
			'2025-01-01T23:60:00Z',
			'2025-01-01T23:59:60Z',
		])
			expect(validBookMetadata({ uploadedAt })).toBe(false)
	})
})
