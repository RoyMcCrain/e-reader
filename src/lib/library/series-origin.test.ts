import { describe, expect, test } from 'vite-plus/test'

import { rememberedSeriesName, rememberSeriesOpened } from './series-origin'

describe('series opened from a shelf history entry', () => {
	test('forgets the oldest entry once more than forty are remembered', () => {
		// Arrange
		rememberSeriesOpened('oldest', '星の旅')

		// Act
		for (let index = 0; index < 40; index++)
			rememberSeriesOpened(`key-${index}`, `series ${index}`)

		// Assert
		expect(rememberedSeriesName('oldest')).toBeUndefined()
		expect(rememberedSeriesName('key-39')).toBe('series 39')
		expect(rememberedSeriesName(undefined)).toBeUndefined()
	})
})
