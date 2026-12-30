import { describe, expect, it } from 'vite-plus/test'

import { seriesHref } from './BookshelfBookSections'

describe('seriesHref', () => {
	it('keeps JSON-parseable series names typed as strings', () => {
		expect(seriesHref('1984')).toBe(
			'/bookshelf/series?name=%221984%22&from=%2Fbookshelf',
		)
		expect(seriesHref('true')).toBe(
			'/bookshelf/series?name=%22true%22&from=%2Fbookshelf',
		)
	})

	it('encodes lone surrogates without throwing', () => {
		expect(seriesHref('前\uD800後')).toBe(
			'/bookshelf/series?name=%E5%89%8D%EF%BF%BD%E5%BE%8C&from=%2Fbookshelf',
		)
	})
})
