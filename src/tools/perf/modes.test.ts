import { describe, expect, test } from 'vite-plus/test'

import { parseMode, traceEnabled } from './modes.ts'

describe('parseMode', () => {
	test('accepts the supported modes', () => {
		for (const mode of ['all', 'lighthouse', 'sitespeed', 'devtools', 'large'])
			expect(parseMode(mode)).toBe(mode)
	})

	test('rejects unknown and missing modes', () => {
		expect(() => parseMode('https://example.com')).toThrow('Unknown mode')
		expect(() => parseMode(undefined)).toThrow('Unknown mode')
	})
})

describe('traceEnabled', () => {
	test('enables tracing only for PERF_TRACE set to 1', () => {
		expect(traceEnabled('1')).toBe(true)
		expect(traceEnabled(undefined)).toBe(false)
		expect(traceEnabled('')).toBe(false)
		expect(traceEnabled('0')).toBe(false)
		expect(traceEnabled('true')).toBe(false)
	})
})
