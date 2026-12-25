import { describe, expect, test } from 'vite-plus/test'

import {
	EAGER_SHELF_COUNT,
	addRevealed,
	shouldRenderShelfBody,
} from '#components/library/shelf-visibility'

describe('shouldRenderShelfBody', () => {
	test('renders every shelf when lazy rendering is off', () => {
		// Arrange
		const revealed = new Set<string>()

		// Act
		const rendered = shouldRenderShelfBody({
			lazy: false,
			index: EAGER_SHELF_COUNT + 5,
			key: 'far',
			revealed,
		})

		// Assert
		expect(rendered).toBe(true)
	})

	test('renders the first shelves before the observer reports them', () => {
		// Arrange
		const revealed = new Set<string>()

		// Act
		const rendered = shouldRenderShelfBody({
			lazy: true,
			index: EAGER_SHELF_COUNT - 1,
			key: 'early',
			revealed,
		})

		// Assert
		expect(rendered).toBe(true)
	})

	test('keeps later shelves as placeholders until they are revealed', () => {
		// Arrange
		const revealed = new Set<string>()

		// Act
		const rendered = shouldRenderShelfBody({
			lazy: true,
			index: EAGER_SHELF_COUNT,
			key: 'series:far',
			revealed,
		})

		// Assert
		expect(rendered).toBe(false)
	})

	test('renders a later shelf once its key is revealed', () => {
		// Arrange
		const revealed = new Set(['series:far'])

		// Act
		const rendered = shouldRenderShelfBody({
			lazy: true,
			index: EAGER_SHELF_COUNT + 20,
			key: 'series:far',
			revealed,
		})

		// Assert
		expect(rendered).toBe(true)
	})
})

describe('addRevealed', () => {
	test('returns the same set when every key is already revealed', () => {
		// Arrange
		const revealed = new Set(['a'])

		// Act
		const next = addRevealed(revealed, ['a'])

		// Assert
		expect(next).toBe(revealed)
	})

	test('adds only the new keys to a copy of the set', () => {
		// Arrange
		const revealed = new Set(['a'])

		// Act
		const next = addRevealed(revealed, ['a', 'b'])

		// Assert
		expect([...next]).toEqual(['a', 'b'])
		expect([...revealed]).toEqual(['a'])
	})
})
