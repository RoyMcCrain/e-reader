import { describe, expect, test } from 'vite-plus/test'

import { fileBaseName, fileNameFor, fileNameMatchesFormat } from './file-name'

describe('file names', () => {
	test('strips only a book extension to reach the editable base', () => {
		expect(fileBaseName('本.epub')).toBe('本')
		expect(fileBaseName('本.ZIP')).toBe('本')
		expect(fileBaseName('本.txt')).toBe('本.txt')
	})

	test('adds the format extension back to an edited base', () => {
		expect(fileNameFor('新しい名前', 'zip')).toBe('新しい名前.zip')
	})

	test('does not double an extension the user already typed', () => {
		expect(fileNameFor('新.epub', 'epub')).toBe('新.epub')
		expect(fileNameFor(' 新.EPUB ', 'epub')).toBe('新.epub')
		expect(fileNameFor('新.zip', 'epub')).toBe('新.zip.epub')
	})

	test('accepts only the target format extension with a nonblank base', () => {
		expect(fileNameMatchesFormat('本.EPUB', 'epub')).toBe(true)
		expect(fileNameMatchesFormat('本.zip', 'epub')).toBe(false)
		expect(fileNameMatchesFormat('本', 'epub')).toBe(false)
		expect(fileNameMatchesFormat('.epub', 'epub')).toBe(false)
		expect(fileNameMatchesFormat('  .epub', 'epub')).toBe(false)
	})
})
