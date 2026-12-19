import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import {
	readCachedReadLater,
	readCachedRecency,
	READ_LATER_CACHE_KEY,
	RECENCY_CACHE_KEY,
	writeCachedReadLater,
	writeCachedRecency,
} from './device-cache'

const storage = () => {
	const values = new Map<string, string>()
	const instance = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => values.set(key, value),
	}
	vi.stubGlobal('localStorage', instance)
	return values
}

afterEach(() => vi.unstubAllGlobals())

describe('library device cache', () => {
	test('round trips read-later and recency data', () => {
		storage()
		const readLater = {
			books: [{ bookId: 'a'.repeat(64), savedAt: 10 }],
			series: [{ series: 'Saga', savedAt: 20 }],
		}
		const recency = { ['a'.repeat(64)]: 30_000 }
		writeCachedReadLater(readLater)
		writeCachedRecency(recency)
		expect(readCachedReadLater()).toEqual(readLater)
		expect(readCachedRecency()).toEqual(recency)
	})

	test('rejects malformed and foreign cache data', () => {
		const values = storage()
		values.set(READ_LATER_CACHE_KEY, '{not json')
		expect(readCachedReadLater()).toBeUndefined()
		values.set(READ_LATER_CACHE_KEY, JSON.stringify({ saves: [] }))
		expect(readCachedReadLater()).toBeUndefined()
		values.set(RECENCY_CACHE_KEY, JSON.stringify({ wrong: 'shape' }))
		expect(readCachedRecency()).toBeUndefined()
		// A valid book id with an invalid time, then a valid time under a key that is no book id.
		const bookId = 'a'.repeat(64)
		for (const stored of [
			{ [bookId]: -1 },
			{ [bookId]: '30000' },
			{ [bookId]: 30_000, book: 30_000 },
			'{"__proto__":30000}',
		]) {
			values.set(
				RECENCY_CACHE_KEY,
				typeof stored === 'string' ? stored : JSON.stringify(stored),
			)
			expect(readCachedRecency(), JSON.stringify(stored)).toBeUndefined()
		}
	})

	test('storage read and write errors are silent', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked')
			},
			setItem: () => {
				throw new Error('full')
			},
		})
		expect(readCachedReadLater()).toBeUndefined()
		expect(readCachedRecency()).toBeUndefined()
		expect(() => writeCachedReadLater({ books: [], series: [] })).not.toThrow()
		expect(() => writeCachedRecency({})).not.toThrow()
	})
})
