import { describe, expect, test } from 'vite-plus/test'

import { parseTargetName } from './targets.ts'

describe('parseTargetName', () => {
	test('defaults to the sample target when unset', () => {
		expect(parseTargetName(undefined)).toBe('sample')
	})

	test('accepts the fixed target names', () => {
		expect(parseTargetName('sample')).toBe('sample')
		expect(parseTargetName('large')).toBe('large')
	})

	test('rejects unknown names', () => {
		expect(() => parseTargetName('../etc')).toThrow('Unknown PERF_TARGET')
		expect(() => parseTargetName('')).toThrow('Unknown PERF_TARGET')
	})
})
