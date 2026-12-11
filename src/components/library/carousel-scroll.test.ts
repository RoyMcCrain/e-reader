import { expect, test } from 'vite-plus/test'

import { scrollStateOf } from './carousel-scroll'

const element = (scrollWidth: number, clientWidth: number, scrollLeft = 0) => ({
	scrollWidth,
	clientWidth,
	scrollLeft,
})

test('detects overflow from the track width rather than the wider carousel width', () => {
	expect(scrollStateOf(element(520, 500))).toBe('start')
})

test('reports a track that fits or only overflows within the pixel tolerance', () => {
	expect(scrollStateOf(element(500, 500))).toBe('none')
	expect(scrollStateOf(element(480, 500))).toBe('none')
	expect(scrollStateOf(element(501, 500, 1))).toBe('none')
})

test('reports start, middle, and end positions with the pixel tolerance', () => {
	expect(scrollStateOf(element(1000, 500, 1))).toBe('start')
	expect(scrollStateOf(element(1000, 500, 250))).toBe('middle')
	expect(scrollStateOf(element(1000, 500, 499))).toBe('end')
})
