import { describe, expect, test } from 'vite-plus/test'

import { parseMode } from './modes.ts'

describe('parseMode', () => {
	test('accepts the four supported modes', () => {
		for (const mode of ['all', 'lighthouse', 'sitespeed', 'devtools'])
			expect(parseMode(mode)).toBe(mode)
	})

	test('rejects unknown and missing modes', () => {
		expect(() => parseMode('https://example.com')).toThrow('Unknown mode')
		expect(() => parseMode(undefined)).toThrow('Unknown mode')
	})
})
