import { expect, test } from 'vite-plus/test'

import { waitForCatalog } from './wait-for-catalog'

test('an aborted consumer rejects promptly while a sharing consumer still receives the result', async () => {
	let resolveShared: (books: string[]) => void = () => {}
	const shared = new Promise<string[]>((resolve) => {
		resolveShared = resolve
	})
	const leaving = new AbortController()
	const staying = new AbortController()
	const left = waitForCatalog(shared, leaving.signal)
	const stayed = waitForCatalog(shared, staying.signal)

	leaving.abort('left early')
	await expect(left).rejects.toBe('left early')

	resolveShared(['book-1'])
	await expect(stayed).resolves.toEqual(['book-1'])
})
