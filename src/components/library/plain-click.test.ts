import { describe, expect, test } from 'vite-plus/test'

import { isPlainClick } from './plain-click'

const click = {
	button: 0,
	metaKey: false,
	ctrlKey: false,
	shiftKey: false,
	altKey: false,
	defaultPrevented: false,
}

describe('isPlainClick', () => {
	test('accepts a primary click without modifier keys', () => {
		expect(isPlainClick(click)).toBe(true)
	})

	test('leaves new-tab, new-window and download clicks to the browser', () => {
		for (const key of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const)
			expect(isPlainClick({ ...click, [key]: true })).toBe(false)
		expect(isPlainClick({ ...click, button: 1 })).toBe(false)
	})

	test('respects a click that another handler already prevented', () => {
		expect(isPlainClick({ ...click, defaultPrevented: true })).toBe(false)
	})
})
