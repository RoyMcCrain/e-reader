import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test'

import { notifyCatalogDenied } from '#lib/library/catalog-access'
import {
	clearPendingStatuses,
	waitStatusWrites,
	type ReadingStatuses,
} from '#lib/library/reading-status'

import {
	createReadingStatusStore,
	updateReadingStatus,
} from './use-reading-statuses'

const bookId = (letter: string) => letter.repeat(64)
const pendingPrefix = 'shiori.reading-status.pending.v2.'
const pendingKey = (id: string) => `${pendingPrefix}${id}`
const settle = () => new Promise<void>((done) => setTimeout(done, 0))

const deferred = <T>() => {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

const response = ({
	status = 200,
	body = {},
}: {
	status?: number
	body?: unknown
} = {}) =>
	({
		ok: status >= 200 && status < 300,
		status,
		body: { cancel: vi.fn().mockResolvedValue(undefined) },
		json: vi.fn().mockResolvedValue(body),
	}) as unknown as Response

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
let storage: Map<string, string>
let originalFetch: typeof fetch
let originalStorage: PropertyDescriptor | undefined

beforeEach(() => {
	originalFetch = globalThis.fetch
	originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
	fetchMock = vi.fn()
	globalThis.fetch = fetchMock as unknown as typeof fetch
	storage = new Map()
	Object.defineProperty(globalThis, 'localStorage', {
		configurable: true,
		value: {
			get length() {
				return storage.size
			},
			key: (index: number) => [...storage.keys()][index] ?? null,
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => void storage.set(key, value),
			removeItem: (key: string) => void storage.delete(key),
		},
	})
})

afterEach(async () => {
	await waitStatusWrites()
	clearPendingStatuses()
	globalThis.fetch = originalFetch
	if (originalStorage)
		Object.defineProperty(globalThis, 'localStorage', originalStorage)
	else Reflect.deleteProperty(globalThis, 'localStorage')
})

const loadStore = async (
	store: ReturnType<typeof createReadingStatusStore>,
) => {
	const stop = store.subscribe(vi.fn())
	await settle()
	return stop
}

const mutationUi = () => {
	let savingIds = new Set<string>()
	let error = ''
	const ui = {
		get savingIds() {
			return savingIds
		},
		setSaving: (id: string, saving: boolean) => {
			const next = new Set(savingIds)
			if (saving) next.add(id)
			else next.delete(id)
			savingIds = next
		},
		setError: (value: string) => {
			error = value
		},
	}
	return { ui, error: () => error, savingIds: () => savingIds }
}

const requestSummary = (call: [RequestInfo | URL, RequestInit?]) => {
	const [input, init] = call
	const url =
		input instanceof Request
			? input.url
			: input instanceof URL
				? input.href
				: input
	return {
		url,
		method: init?.method ?? 'GET',
		body: init?.body ? (JSON.parse(init.body as string) as unknown) : undefined,
	}
}

test('load sends pending writes before GET and removes the pending entry', async () => {
	const id = bookId('a')
	storage.set(pendingKey(id), JSON.stringify({ op: 'start', reportedAt: 10 }))
	fetchMock.mockImplementation(
		async (input: RequestInfo | URL, init?: RequestInit) =>
			init?.method === 'POST'
				? response()
				: response({ body: { statuses: [{ bookId: id, status: 'reading' }] } }),
	)
	const store = createReadingStatusStore()
	const stop = await loadStore(store)
	expect(fetchMock.mock.calls.map((call) => requestSummary(call))).toEqual([
		{
			url: `/api/reading-status/${id}`,
			method: 'POST',
			body: { reportedAt: 10 },
		},
		{ url: '/api/reading-status', method: 'GET', body: undefined },
	])
	expect(storage.has(pendingKey(id))).toBe(false)
	expect(store.getSnapshot().value).toEqual({
		statuses: { [id]: 'reading' },
		failed: false,
	})
	stop()
})

test('403 drops statuses and 500 keeps previous statuses', async () => {
	const statuses: ReadingStatuses = { [bookId('a')]: 'finished' }
	fetchMock.mockResolvedValueOnce(
		response({
			body: { statuses: [{ bookId: bookId('a'), status: 'finished' }] },
		}),
	)
	const store = createReadingStatusStore()
	const stop = await loadStore(store)
	fetchMock.mockResolvedValueOnce(response({ status: 403 }))
	await store.reload()
	expect(store.getSnapshot().value).toEqual({ failed: true })
	fetchMock.mockResolvedValueOnce(
		response({
			body: { statuses: [{ bookId: bookId('a'), status: 'finished' }] },
		}),
	)
	await store.reload()
	fetchMock.mockResolvedValueOnce(response({ status: 500 }))
	await store.reload()
	expect(store.getSnapshot().value).toEqual({ statuses, failed: true })
	stop()
})

test('catalog denial drops statuses immediately', async () => {
	const id = bookId('a')
	fetchMock.mockResolvedValue(
		response({ body: { statuses: [{ bookId: id, status: 'reading' }] } }),
	)
	const store = createReadingStatusStore()
	const stop = await loadStore(store)
	notifyCatalogDenied()
	expect(store.getSnapshot().value).toEqual({ failed: true })
	stop()
})

test('successful setStatus keeps the new value and clears saving', async () => {
	const id = bookId('a')
	const store = createReadingStatusStore()
	store.update((current) => ({ ...current, statuses: { [id]: 'reading' } }))
	const { ui, error, savingIds } = mutationUi()
	fetchMock.mockResolvedValue(response())
	await updateReadingStatus(store, ui, id, 'finished')
	expect(requestSummary(fetchMock.mock.calls[0]!)).toEqual({
		url: `/api/reading-status/${id}`,
		method: 'PUT',
		body: { status: 'finished' },
	})
	expect(store.getSnapshot().value.statuses).toEqual({ [id]: 'finished' })
	expect(error()).toBe('')
	expect(savingIds().has(id)).toBe(false)
})

test('failed setStatus rolls back and restores the pending entry', async () => {
	const id = bookId('a')
	const pending = { op: 'finished', reportedAt: 10 }
	storage.set(pendingKey(id), JSON.stringify(pending))
	const store = createReadingStatusStore()
	store.update((current) => ({ ...current, statuses: { [id]: 'reading' } }))
	const { ui, error } = mutationUi()
	fetchMock.mockResolvedValue(response({ status: 500 }))
	await updateReadingStatus(store, ui, id, 'unread')
	expect(store.getSnapshot().value.statuses).toEqual({ [id]: 'reading' })
	expect(JSON.parse(storage.get(pendingKey(id))!)).toEqual(pending)
	expect(error()).toBe('読書状態を保存できませんでした。')
})

test('a second setStatus for a saving book does nothing', async () => {
	const id = bookId('a')
	const pending = deferred<Response>()
	fetchMock.mockReturnValue(pending.promise)
	const store = createReadingStatusStore()
	store.update((current) => ({ ...current, statuses: { [id]: 'reading' } }))
	const { ui } = mutationUi()
	const first = updateReadingStatus(store, ui, id, 'finished')
	await updateReadingStatus(store, ui, id, 'unread')
	expect(fetchMock).toHaveBeenCalledTimes(1)
	pending.resolve(response())
	await first
})

test('catalog denial during a failed save does not recreate statuses', async () => {
	const id = bookId('a')
	const deferredResponse = deferred<Response>()
	fetchMock.mockResolvedValueOnce(
		response({ body: { statuses: [{ bookId: id, status: 'reading' }] } }),
	)
	const store = createReadingStatusStore()
	const stop = await loadStore(store)
	fetchMock.mockReturnValue(deferredResponse.promise)
	const { ui } = mutationUi()
	const saving = updateReadingStatus(store, ui, id, 'finished')
	notifyCatalogDenied()
	deferredResponse.resolve(response({ status: 500 }))
	await saving
	expect(store.getSnapshot().value).toEqual({ failed: true })
	stop()
})
