import 'fake-indexeddb/auto'
import { afterEach, describe, expect, test } from 'vite-plus/test'

import {
	listOfflineSaves,
	removeOfflineBook,
	saveOfflineBook,
} from './offline-books'
import { openCloudBookFile } from './open-cloud-book'

const book = {
	id: 'a'.repeat(64),
	name: '巻1.epub',
	format: 'epub',
	size: 3,
} as const
const originalFetch = globalThis.fetch

afterEach(async () => {
	globalThis.fetch = originalFetch
	for (const save of await listOfflineSaves())
		await removeOfflineBook(save.bookId)
})

describe('openCloudBookFile', () => {
	test('opens the downloaded file', async () => {
		globalThis.fetch = async () =>
			new Response('downloaded', {
				headers: { 'content-type': 'application/epub+zip' },
			})
		let opened: File | undefined
		let error = ''

		await openCloudBookFile({
			book,
			signal: new AbortController().signal,
			setFile: (file) => {
				opened = file
			},
			setDownloadError: (message) => {
				error = message
			},
		})

		expect(await opened?.text()).toBe('downloaded')
		expect(error).toBe('')
	})

	test('falls back to the offline save when downloading fails', async () => {
		await saveOfflineBook(book, new Blob(['saved']))
		globalThis.fetch = async () =>
			new Response('missing', {
				status: 404,
				headers: { 'content-type': 'application/epub+zip' },
			})
		let opened: File | undefined
		let error = ''

		await openCloudBookFile({
			book,
			signal: new AbortController().signal,
			setFile: (file) => {
				opened = file
			},
			setDownloadError: (message) => {
				error = message
			},
		})

		expect(await opened?.text()).toBe('saved')
		expect(error).toBe('')
	})

	test('reports the download failure when no offline save exists', async () => {
		globalThis.fetch = async () =>
			new Response('missing', {
				status: 404,
				headers: { 'content-type': 'application/epub+zip' },
			})
		let opened: File | undefined
		let error = ''

		await openCloudBookFile({
			book,
			signal: new AbortController().signal,
			setFile: (file) => {
				opened = file
			},
			setDownloadError: (message) => {
				error = message
			},
		})

		expect(opened).toBeUndefined()
		expect(error).toBe(
			'本をダウンロードできませんでした。通信状況を確認して、もう一度お試しください。',
		)
	})

	test('does not open or report anything after cancellation', async () => {
		const controller = new AbortController()
		globalThis.fetch = async () => {
			controller.abort()
			throw new DOMException('aborted', 'AbortError')
		}
		let opened: File | undefined
		let error = ''

		await openCloudBookFile({
			book,
			signal: controller.signal,
			setFile: (file) => {
				opened = file
			},
			setDownloadError: (message) => {
				error = message
			},
		})

		expect(opened).toBeUndefined()
		expect(error).toBe('')
	})
})
