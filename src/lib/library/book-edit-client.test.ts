import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { editFailureMessage } from './book-edit-client'
import type { CloudBook } from './types'

const id = 'a'.repeat(64)
const book: CloudBook = { id, name: 'A.epub', format: 'epub', size: 4 }
const request = {
	kind: 'books' as const,
	ids: [id],
	changes: { genre: 'novel' as const },
}
afterEach(() => {
	vi.unstubAllGlobals()
})

describe('editFailureMessage', () => {
	test('explains expected failures in Japanese', () => {
		expect(editFailureMessage(403)).toContain('所有者')
		expect(editFailureMessage(409)).toContain('別の変更')
		expect(editFailureMessage(503)).toContain('利用できません')
		expect(editFailureMessage(500)).toContain('保存できませんでした')
	})
})

describe('saveBookEdit', () => {
	test('sends JSON PATCH and commits the response without another list GET', async () => {
		vi.stubGlobal('window', {})
		const calls: string[] = []
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				const method = init?.method ?? 'GET'
				calls.push(method)
				return Response.json({ books: [{ ...book, genre: 'novel' }] })
			}),
		)
		vi.resetModules()
		const client = await import('./book-edit-client')
		const catalog = await import('./catalog')
		const result = await client.saveBookEdit(request)
		expect(result).toEqual({ ok: true, books: [{ ...book, genre: 'novel' }] })
		expect(await catalog.readCatalog(new AbortController().signal)).toEqual(
			result,
		)
		expect(calls).toEqual(['PATCH'])
	})

	test('denied PATCH keeps the list, sets auth, and notifies once', async () => {
		vi.stubGlobal('window', {})
		const denied = vi.fn()
		vi.resetModules()
		const access = await import('./catalog-access')
		access.subscribeCatalogDenied(denied)
		const catalog = await import('./catalog')
		await catalog.commitCatalog([book])
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('denied', { status: 403 })),
		)
		const client = await import('./book-edit-client')
		expect(await client.saveBookEdit(request)).toEqual({
			ok: false,
			status: 403,
		})
		expect(catalog.getCatalogSnapshot()).toMatchObject({
			books: [book],
			error: 'auth',
		})
		expect(denied).toHaveBeenCalledOnce()
	})

	test.each([409, 200])(
		'status %i triggers a list refresh when the result cannot be trusted',
		async (status) => {
			vi.stubGlobal('window', {})
			const calls: string[] = []
			vi.stubGlobal(
				'fetch',
				vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
					const method = init?.method ?? 'GET'
					calls.push(method)
					if (method === 'PATCH')
						return status === 409
							? new Response('conflict', { status })
							: Response.json({ nope: true })
					return Response.json({ books: [book] })
				}),
			)
			vi.resetModules()
			const client = await import('./book-edit-client')
			expect(await client.saveBookEdit(request)).toEqual({ ok: false, status })
			await vi.waitFor(() => expect(calls).toContain('GET'))
		},
	)
})
