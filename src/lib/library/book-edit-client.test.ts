import { describe, expect, test, vi, afterEach } from 'vite-plus/test'

import { saveBookEdit, editFailureMessage } from './book-edit-client'

const id = 'a'.repeat(64)

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('editFailureMessage', () => {
	test('explains the forbidden, conflict, and unavailable outcomes in Japanese', () => {
		expect(editFailureMessage(403)).toContain('所有者')
		expect(editFailureMessage(409)).toContain('別の変更')
		expect(editFailureMessage(503)).toContain('利用できません')
		expect(editFailureMessage(500)).toContain('保存できませんでした')
	})
})

describe('saveBookEdit', () => {
	test('sends a JSON PATCH and returns the books the server committed', async () => {
		const books = [
			{ id, name: 'A.epub', format: 'epub', size: 4, genre: 'novel' },
		]
		const fetchMock = vi.fn(async () => Response.json({ books }))
		vi.stubGlobal('fetch', fetchMock)
		const result = await saveBookEdit({
			kind: 'books',
			ids: [id],
			changes: { genre: 'novel' },
		})
		expect(result).toEqual({ ok: true, books })
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/books',
			expect.objectContaining({
				method: 'PATCH',
				credentials: 'same-origin',
				headers: { 'Content-Type': 'application/json' },
			}),
		)
	})

	test('reports the status code for a rejected save without throwing', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('x', { status: 409 })),
		)
		const result = await saveBookEdit({
			kind: 'rename-series',
			from: 'a',
			to: 'b',
		})
		expect(result).toEqual({ ok: false, status: 409 })
	})
})
