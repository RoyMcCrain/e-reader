import { describe, expect, it } from 'vitest'

import { coverTilt } from '#lib/library/cover-tilt'

const rect = { left: 100, top: 200, width: 200, height: 400 }

describe('coverTilt', () => {
	it('stays flat with the glare centred when the pointer is at the centre', () => {
		expect(coverTilt(rect, 200, 400)).toEqual({
			rotateX: 0,
			rotateY: 0,
			glareX: 50,
			glareY: 50,
		})
	})

	it('leans toward the pointer at the top-right corner', () => {
		expect(coverTilt(rect, 300, 200)).toEqual({
			rotateX: 10,
			rotateY: 10,
			glareX: 100,
			glareY: 0,
		})
	})

	it('caps the lean when the pointer leaves the card', () => {
		expect(coverTilt(rect, 0, 1000)).toEqual({
			rotateX: -10,
			rotateY: -10,
			glareX: 0,
			glareY: 100,
		})
	})
})
