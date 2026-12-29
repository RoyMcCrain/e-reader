import { describe, expect, test } from 'vite-plus/test'

import {
	EAGER_SHELF_COUNT,
	shouldRenderShelfBody,
} from '#components/library/shelf-visibility'

describe('shouldRenderShelfBody', () => {
	test('renders every shelf when lazy rendering is off', () => {
		expect(
			shouldRenderShelfBody({
				lazy: false,
				index: EAGER_SHELF_COUNT + 5,
				revealed: false,
			}),
		).toBe(true)
	})

	test('renders the first shelves before the observer reports them', () => {
		expect(
			shouldRenderShelfBody({
				lazy: true,
				index: EAGER_SHELF_COUNT - 1,
				revealed: false,
			}),
		).toBe(true)
	})

	test('keeps later shelves as placeholders until they are revealed', () => {
		expect(
			shouldRenderShelfBody({
				lazy: true,
				index: EAGER_SHELF_COUNT,
				revealed: false,
			}),
		).toBe(false)
	})

	test('renders a later shelf once it is revealed', () => {
		expect(
			shouldRenderShelfBody({
				lazy: true,
				index: EAGER_SHELF_COUNT + 20,
				revealed: true,
			}),
		).toBe(true)
	})
})
