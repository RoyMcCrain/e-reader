import { describe, expect, it } from 'vitest'

import {
	coverTilt,
	followDeviceTilt,
	screenTilt,
} from '#lib/library/cover-tilt'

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

describe('followDeviceTilt', () => {
	it('stays flat at the first reading, which becomes the resting pose', () => {
		const { tilt } = followDeviceTilt(undefined, { x: 5, y: 40 })
		expect(tilt).toEqual({ rotateX: 0, rotateY: 0, glareX: 50, glareY: 50 })
	})

	it('leans the card toward a phone tipped right and away from its rest', () => {
		const { tilt } = followDeviceTilt({ x: 0, y: 0 }, { x: 9, y: -9 })
		expect(tilt.rotateY).toBeGreaterThan(0)
		expect(tilt.rotateX).toBeGreaterThan(0)
		expect(tilt.glareX).toBeGreaterThan(50)
		expect(tilt.glareY).toBeLessThan(50)
	})

	it('caps the lean for a steep tilt', () => {
		const { tilt } = followDeviceTilt({ x: 0, y: 0 }, { x: 90, y: 90 })
		expect(tilt).toEqual({
			rotateX: -10,
			rotateY: 10,
			glareX: 100,
			glareY: 100,
		})
	})

	it('drifts the rest toward a held pose so a steady grip settles back', () => {
		let state = followDeviceTilt({ x: 0, y: 0 }, { x: 9, y: 0 })
		const first = state.tilt.rotateY
		for (let i = 0; i < 200; i += 1)
			state = followDeviceTilt(state.rest, { x: 9, y: 0 })
		expect(state.tilt.rotateY).toBeLessThan(first / 10)
	})
})

describe('screenTilt', () => {
	it('keeps gamma/beta as x/y in portrait', () => {
		expect(screenTilt(30, 10, 0)).toEqual({ x: 10, y: 30 })
	})

	it('swaps axes in landscape so "right" still means right on screen', () => {
		expect(screenTilt(30, 10, 90)).toEqual({ x: 30, y: -10 })
		expect(screenTilt(30, 10, 270)).toEqual({ x: -30, y: 10 })
	})
})
