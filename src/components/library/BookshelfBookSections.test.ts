import { describe, expect, it } from 'vite-plus/test'

import {
	carouselInitialCountForWidth,
	carouselRowCapacityForWidth,
	recentInitialCountForWidth,
	seriesHref,
} from './BookshelfBookSections'

describe('carouselInitialCountForWidth', () => {
	it('starts compact tablet rows with four cards', () => {
		expect(carouselInitialCountForWidth(800, true)).toBe(4)
		expect(carouselInitialCountForWidth(848, true)).toBe(4)
		expect(carouselInitialCountForWidth(1280, true)).toBe(4)
	})

	it('keeps phone and desktop rows unchanged', () => {
		expect(carouselInitialCountForWidth(390, false)).toBe(2)
		expect(carouselInitialCountForWidth(390, true)).toBe(3)
		expect(carouselInitialCountForWidth(1440, false)).toBe(6)
	})
})

describe('carouselRowCapacityForWidth', () => {
	it('keeps the full row capacity available for short shelves', () => {
		expect(carouselRowCapacityForWidth(800, true)).toBe(5)
		expect(carouselRowCapacityForWidth(848, true)).toBe(6)
		expect(carouselRowCapacityForWidth(1280, true)).toBe(6)
	})
})

describe('recentInitialCountForWidth', () => {
	it('virtualizes the recent row only at compact tablet widths', () => {
		expect(recentInitialCountForWidth(800, true)).toBe(4)
		expect(recentInitialCountForWidth(1280, true)).toBe(4)
		expect(recentInitialCountForWidth(390, true)).toBe(8)
		expect(recentInitialCountForWidth(1440, false)).toBe(8)
	})
})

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
