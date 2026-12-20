import { afterEach, describe, expect, test } from 'vite-plus/test'

import {
	DEFAULT_SHELF_VIEW,
	readShelfView,
	SHELF_VIEW_KEY,
	writeShelfView,
} from './shelf-view'

const storageDescriptor = Object.getOwnPropertyDescriptor(
	globalThis,
	'localStorage',
)

afterEach(() => {
	if (storageDescriptor)
		Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
	else Reflect.deleteProperty(globalThis, 'localStorage')
})

const memoryStorage = () => {
	const values = new Map<string, string>()
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
	}
	Object.defineProperty(globalThis, 'localStorage', {
		configurable: true,
		value: storage,
	})
	return values
}

describe('bookshelf view', () => {
	test('round-trips a written view', () => {
		// Arrange
		memoryStorage()
		const view = { sort: 'title', genre: 'manga' } as const
		// Act
		writeShelfView(view)
		// Assert
		expect(readShelfView()).toEqual(view)
	})

	test('returns defaults when nothing is stored or storage is absent', () => {
		// Arrange
		memoryStorage()
		// Act / Assert
		expect(readShelfView()).toEqual(DEFAULT_SHELF_VIEW)
		Reflect.deleteProperty(globalThis, 'localStorage')
		expect(readShelfView()).toEqual(DEFAULT_SHELF_VIEW)
	})

	test('defaults each invalid field without discarding its valid sibling', () => {
		// Arrange
		const values = memoryStorage()
		// Act / Assert
		values.set(
			SHELF_VIEW_KEY,
			JSON.stringify({ sort: 'newest', genre: 'bogus' }),
		)
		expect(readShelfView()).toEqual({ sort: 'newest', genre: 'all' })
		values.set(
			SHELF_VIEW_KEY,
			JSON.stringify({ sort: 'bogus', genre: 'manga' }),
		)
		expect(readShelfView()).toEqual({ sort: 'series', genre: 'manga' })
	})

	test('returns defaults for broken JSON and non-object JSON values', () => {
		// Arrange
		const values = memoryStorage()
		// Act / Assert
		values.set(SHELF_VIEW_KEY, '{broken')
		expect(readShelfView()).toEqual(DEFAULT_SHELF_VIEW)
		for (const value of [null, 'x']) {
			values.set(SHELF_VIEW_KEY, JSON.stringify(value))
			expect(readShelfView()).toEqual(DEFAULT_SHELF_VIEW)
		}
	})

	test('does not throw when storage methods throw', () => {
		// Arrange
		Object.defineProperty(globalThis, 'localStorage', {
			configurable: true,
			value: {
				getItem: () => {
					throw new Error('SecurityError')
				},
				setItem: () => {
					throw new Error('QuotaExceededError')
				},
			},
		})
		// Act / Assert
		expect(readShelfView()).toEqual(DEFAULT_SHELF_VIEW)
		expect(() => writeShelfView(DEFAULT_SHELF_VIEW)).not.toThrow()
	})
})
