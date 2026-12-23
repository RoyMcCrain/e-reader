import {
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from 'vite-plus/test'

import {
	clearPendingStatuses,
	countStatuses,
	fetchStatuses,
	flushStatusWrites,
	parseStatusFilter,
	parseStatuses,
	restorePendingStatus,
	sendStatusWrite,
	statusFilterOptions,
	statusOf,
	takePendingStatus,
	waitStatusWrites,
	writeStatus,
} from './reading-status'

const bookId = (letter: string) => letter.repeat(64)
const pendingPrefix = 'shiori.reading-status.pending.v2.'
const legacyPendingKey = 'shiori.reading-status.pending.v1'
const pendingKey = (id: string) => `${pendingPrefix}${id}`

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

const storedPending = () => {
	const values: Record<string, unknown> = {}
	for (const [key, raw] of storage) {
		if (!key.startsWith(pendingPrefix)) continue
		values[key.slice(pendingPrefix.length)] = JSON.parse(raw) as unknown
	}
	return values
}

const storedPendingRaw = () => storage.get(pendingKey(bookId('a'))) ?? null

const requestBody = (init: RequestInit): unknown =>
	JSON.parse(init.body as string)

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

describe('reading status parsing', () => {
	test('exposes the filter labels and parses only known filter values', () => {
		expect(statusFilterOptions).toEqual([
			{ value: 'all', label: 'すべて' },
			{ value: 'unread', label: '未読' },
			{ value: 'reading', label: '途中' },
			{ value: 'finished', label: '完了' },
		])
		for (const option of statusFilterOptions)
			expect(parseStatusFilter(option.value)).toBe(option.value)
		expect(parseStatusFilter('unknown')).toBeUndefined()
		expect(parseStatusFilter(undefined)).toBeUndefined()
	})

	test('drops malformed rows and rejects malformed payloads', () => {
		const finished = bookId('a')
		const reading = bookId('b')
		expect(
			parseStatuses({
				statuses: [
					{ bookId: finished, status: 'finished', updatedAt: 1 },
					{ bookId: reading, status: 'reading', updatedAt: 2 },
					{ bookId: 'bad', status: 'finished', updatedAt: 3 },
					{ bookId: `x${bookId('c')}`, status: 'finished', updatedAt: 4 },
					{ bookId: `${bookId('c')}x`, status: 'finished', updatedAt: 5 },
					{ bookId: bookId('c'), status: 'new', updatedAt: 6 },
					'row',
				],
			}),
		).toEqual({ [finished]: 'finished', [reading]: 'reading' })
		expect(parseStatuses({ statuses: 'bad' })).toBeUndefined()
		expect(parseStatuses(null)).toBeUndefined()
		const callable = Object.assign(() => undefined, {
			statuses: [{ bookId: finished, status: 'finished' }],
		})
		expect(parseStatuses(callable)).toBeUndefined()
	})

	test('treats missing rows as unread and counts the three states', () => {
		const statuses = {
			[bookId('a')]: 'finished' as const,
			[bookId('b')]: 'reading' as const,
		}
		expect(statusOf(statuses, bookId('c'))).toBe('unread')
		expect(
			countStatuses(
				[{ id: bookId('a') }, { id: bookId('b') }, { id: bookId('c') }],
				statuses,
			),
		).toEqual({ unread: 1, reading: 1, finished: 1 })
	})
})

describe('fetchStatuses', () => {
	test('returns parsed statuses and forwards credentials and abort signal', async () => {
		const controller = new AbortController()
		const body = {
			statuses: [{ bookId: bookId('a'), status: 'finished', updatedAt: 1 }],
		}
		fetchMock.mockResolvedValueOnce(response({ body }))
		await expect(fetchStatuses(controller.signal)).resolves.toEqual({
			ok: true,
			statuses: { [bookId('a')]: 'finished' },
		})
		expect(fetchMock).toHaveBeenCalledWith('/api/reading-status', {
			credentials: 'same-origin',
			signal: controller.signal,
		})
	})

	test.each([401, 403])('marks %i as denied', async (status) => {
		fetchMock.mockResolvedValueOnce(response({ status }))
		await expect(fetchStatuses()).resolves.toEqual({ ok: false, denied: true })
	})

	test.each([500])('marks %i as not denied', async (status) => {
		fetchMock.mockResolvedValueOnce(response({ status }))
		await expect(fetchStatuses()).resolves.toEqual({ ok: false, denied: false })
	})

	test('marks network failures and malformed success bodies as not denied', async () => {
		fetchMock.mockRejectedValueOnce(new Error('offline'))
		await expect(fetchStatuses()).resolves.toEqual({ ok: false, denied: false })
		fetchMock.mockResolvedValueOnce(response({ body: { statuses: 'bad' } }))
		await expect(fetchStatuses()).resolves.toEqual({ ok: false, denied: false })
	})
})

describe('writeStatus', () => {
	test('uses the documented method and body for each operation', async () => {
		fetchMock.mockResolvedValue(response())
		const id = bookId('a')
		await expect(writeStatus(id, { op: 'start', reportedAt: 7 })).resolves.toBe(
			true,
		)
		await expect(writeStatus(id, { op: 'unread' })).resolves.toBe(true)
		await expect(writeStatus(id, { op: 'reading' })).resolves.toBe(true)
		await expect(
			writeStatus(id, { op: 'finished', reportedAt: 12 }),
		).resolves.toBe(true)

		const calls = fetchMock.mock.calls as [string, RequestInit][]
		expect(calls[0]).toEqual([
			`/api/reading-status/${id}`,
			{
				method: 'POST',
				credentials: 'same-origin',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ reportedAt: 7 }),
			},
		])
		expect(calls[1]).toEqual([
			`/api/reading-status/${id}`,
			{ method: 'DELETE', credentials: 'same-origin' },
		])
		expect(calls[2]?.[0]).toBe(`/api/reading-status/${id}`)
		expect(calls[2]?.[1]).toMatchObject({
			method: 'PUT',
			credentials: 'same-origin',
			headers: { 'Content-Type': 'application/json' },
		})
		expect(requestBody(calls[2]![1])).toEqual({
			status: 'reading',
		})
		expect(requestBody(calls[3]![1])).toEqual({
			status: 'finished',
			reportedAt: 12,
		})
	})

	test('returns false for HTTP failures and exceptions', async () => {
		fetchMock.mockResolvedValueOnce(response({ status: 500 }))
		await expect(
			writeStatus(bookId('a'), { op: 'start', reportedAt: 7 }),
		).resolves.toBe(false)
		fetchMock.mockRejectedValueOnce(new Error('offline'))
		await expect(
			writeStatus(bookId('a'), { op: 'start', reportedAt: 7 }),
		).resolves.toBe(false)
	})
})

describe('pending status writes', () => {
	test('stores before sending, removes on success, and waitStatusWrites waits', async () => {
		const pending = deferred<Response>()
		fetchMock.mockReturnValueOnce(pending.promise)
		try {
			sendStatusWrite(bookId('a'), 'start')
			expect(storedPending()[bookId('a')]).toMatchObject({ op: 'start' })
			let waiting = false
			const waiter = waitStatusWrites().then(() => {
				waiting = true
			})
			await Promise.resolve()
			expect(waiting).toBe(false)
			pending.resolve(response())
			await waiter
			expect(waiting).toBe(true)
			expect(storedPendingRaw()).toBeNull()
			expect(fetchMock).toHaveBeenCalledWith(
				`/api/reading-status/${bookId('a')}`,
				expect.objectContaining({ method: 'POST' }),
			)
		} finally {
			pending.resolve(response())
		}
	})

	test('keeps failed writes and does not overwrite a pending finish with a start', async () => {
		fetchMock.mockResolvedValue(response({ status: 500 }))
		sendStatusWrite(bookId('a'), 'finished')
		await waitStatusWrites()
		expect(storedPending()[bookId('a')]).toMatchObject({ op: 'finished' })

		const first = deferred<Response>()
		const second = deferred<Response>()
		const writes = [first, second]
		fetchMock.mockReset()
		fetchMock.mockImplementation(() => {
			const next = writes.shift()!
			return next.promise
		})
		try {
			sendStatusWrite(bookId('b'), 'finished')
			sendStatusWrite(bookId('b'), 'start')
			expect(storedPending()[bookId('b')]).toMatchObject({ op: 'finished' })
			first.resolve(response())
			second.resolve(response())
			await waitStatusWrites()
		} finally {
			first.resolve(response())
			second.resolve(response())
		}
	})

	test('does not send a pending entry removed while another write is in flight', async () => {
		const first = bookId('a')
		const second = bookId('b')
		storage.set(
			pendingKey(first),
			JSON.stringify({ op: 'start', reportedAt: 1 }),
		)
		storage.set(
			pendingKey(second),
			JSON.stringify({ op: 'finished', reportedAt: 2 }),
		)
		const pending = deferred<Response>()
		fetchMock.mockReturnValueOnce(pending.promise)
		const flushing = flushStatusWrites()
		takePendingStatus(second)
		pending.resolve(response())
		await flushing
		expect(fetchMock).toHaveBeenCalledOnce()
		expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/reading-status/${first}`)
	})

	test('waitStatusWrites waits for a running flush', async () => {
		storage.set(
			pendingKey(bookId('a')),
			JSON.stringify({ op: 'start', reportedAt: 1 }),
		)
		const pending = deferred<Response>()
		fetchMock.mockReturnValueOnce(pending.promise)
		const flushing = flushStatusWrites()
		let waiting = false
		const waiter = waitStatusWrites().then(() => {
			waiting = true
		})
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(waiting).toBe(false)
		pending.resolve(response())
		await Promise.all([flushing, waiter])
		expect(waiting).toBe(true)
	})

	test('flushes successful writes and stops when the signal is aborted', async () => {
		fetchMock.mockResolvedValue(response({ status: 500 }))
		sendStatusWrite(bookId('a'), 'start')
		sendStatusWrite(bookId('b'), 'finished')
		await waitStatusWrites()
		expect(Object.keys(storedPending())).toHaveLength(2)

		fetchMock.mockClear()
		fetchMock.mockResolvedValue(response())
		await flushStatusWrites()
		expect(fetchMock).toHaveBeenCalledTimes(2)
		expect(storedPending()).toEqual({})

		fetchMock.mockClear()
		fetchMock.mockResolvedValue(response({ status: 500 }))
		sendStatusWrite(bookId('c'), 'start')
		await waitStatusWrites()
		fetchMock.mockClear()
		const controller = new AbortController()
		controller.abort()
		await flushStatusWrites(controller.signal)
		expect(fetchMock).not.toHaveBeenCalled()
		expect(storedPending()[bookId('c')]).toMatchObject({ op: 'start' })
	})

	test('ignores malformed pending JSON without stopping other books', async () => {
		const corrupt = bookId('a')
		const valid = bookId('b')
		storage.set(pendingKey(corrupt), 'not-json')
		storage.set(
			pendingKey(valid),
			JSON.stringify({ op: 'finished', reportedAt: 7 }),
		)
		fetchMock.mockResolvedValue(response())
		await flushStatusWrites()
		expect(fetchMock).toHaveBeenCalledOnce()
		expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/reading-status/${valid}`)
	})

	test('flushes only valid stored entries with their saved timestamps', async () => {
		const valid = bookId('a')
		storage.set(
			pendingKey(valid),
			JSON.stringify({ op: 'finished', reportedAt: 0 }),
		)
		for (const [letter, entry] of [
			['b', { op: 'finished', reportedAt: -1 }],
			['c', { op: 'finished', reportedAt: 0.5 }],
			['d', { op: 'finished', reportedAt: '0' }],
			['e', { op: 'unknown', reportedAt: 0 }],
		] as const)
			storage.set(pendingKey(bookId(letter)), JSON.stringify(entry))
		storage.set(
			`${pendingPrefix}bad`,
			JSON.stringify({ op: 'finished', reportedAt: 0 }),
		)
		fetchMock.mockResolvedValue(response())
		await flushStatusWrites()
		expect(fetchMock).toHaveBeenCalledTimes(1)
		const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
		expect(requestBody(init)).toEqual({
			status: 'finished',
			reportedAt: 0,
		})
		expect(storedPendingRaw()).toBeNull()
	})

	test('restores the preferred pending entry at each boundary', () => {
		const id = bookId('a')
		const seed = (entry: unknown) =>
			storage.set(pendingKey(id), JSON.stringify(entry))

		seed({ op: 'finished', reportedAt: 10 })
		restorePendingStatus(id, { op: 'start', reportedAt: 20 })
		expect(storedPending()[id]).toEqual({ op: 'finished', reportedAt: 10 })

		seed({ op: 'finished', reportedAt: 10 })
		restorePendingStatus(id, { op: 'finished', reportedAt: 20 })
		expect(storedPending()[id]).toEqual({ op: 'finished', reportedAt: 20 })

		seed({ op: 'finished', reportedAt: 20 })
		restorePendingStatus(id, { op: 'finished', reportedAt: 10 })
		expect(storedPending()[id]).toEqual({ op: 'finished', reportedAt: 20 })

		seed({ op: 'start', reportedAt: 20 })
		restorePendingStatus(id, { op: 'finished', reportedAt: 10 })
		expect(storedPending()[id]).toEqual({ op: 'finished', reportedAt: 10 })

		seed({ op: 'start', reportedAt: 10 })
		restorePendingStatus(id, { op: 'finished', reportedAt: 20 })
		expect(storedPending()[id]).toEqual({ op: 'finished', reportedAt: 20 })

		seed({ op: 'start', reportedAt: 10 })
		restorePendingStatus(id, { op: 'start', reportedAt: 20 })
		expect(storedPending()[id]).toEqual({ op: 'start', reportedAt: 20 })

		seed({ op: 'start', reportedAt: 20 })
		restorePendingStatus(id, { op: 'finished', reportedAt: 20 })
		expect(storedPending()[id]).toEqual({ op: 'finished', reportedAt: 20 })
	})

	test.each([
		{ op: 'finished' as const, reportedAt: 1000 },
		{ op: 'start' as const, reportedAt: 1001 },
		{ op: 'finished' as const, reportedAt: 1001 },
	])(
		'does not remove a newer pending entry when an older write succeeds %#',
		async (replacementEntry) => {
			const id = bookId('a')
			const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
			try {
				const pending = deferred<Response>()
				fetchMock.mockReturnValueOnce(pending.promise)
				sendStatusWrite(id, 'start')
				storage.set(pendingKey(id), JSON.stringify(replacementEntry))
				pending.resolve(response())
				await waitStatusWrites()
				expect(storedPending()[id]).toEqual(replacementEntry)
			} finally {
				now.mockRestore()
			}
		},
	)

	test('stores and sends reportedAt in Unix seconds for automatic writes', async () => {
		const now = vi.spyOn(Date, 'now').mockReturnValue(1_234_567_899)
		try {
			fetchMock.mockResolvedValue(response({ status: 500 }))
			sendStatusWrite(bookId('a'), 'start')
			sendStatusWrite(bookId('b'), 'finished')
			expect(storedPending()[bookId('a')]).toEqual({
				op: 'start',
				reportedAt: 1_234_567,
			})
			expect(storedPending()[bookId('b')]).toEqual({
				op: 'finished',
				reportedAt: 1_234_567,
			})
			await waitStatusWrites()
			const [, startInit] = fetchMock.mock.calls[0] as [string, RequestInit]
			const [, finishedInit] = fetchMock.mock.calls[1] as [string, RequestInit]
			expect(requestBody(startInit)).toEqual({ reportedAt: 1_234_567 })
			expect(requestBody(finishedInit)).toEqual({
				status: 'finished',
				reportedAt: 1_234_567,
			})
		} finally {
			now.mockRestore()
		}
	})

	test('still sends writes when localStorage is unavailable', async () => {
		Reflect.deleteProperty(globalThis, 'localStorage')
		fetchMock.mockResolvedValue(response())
		expect(() => sendStatusWrite(bookId('a'), 'start')).not.toThrow()
		await waitStatusWrites()
		expect(fetchMock).toHaveBeenCalledOnce()
		await expect(flushStatusWrites()).resolves.toBeUndefined()
		expect(() => clearPendingStatuses()).not.toThrow()
	})

	test('taking an absent entry leaves another book pending', () => {
		const id = bookId('a')
		const other = bookId('b')
		const replacement = { op: 'finished', reportedAt: 20 }
		storage.set(pendingKey(other), JSON.stringify(replacement))
		expect(takePendingStatus(id)).toBeUndefined()
		expect(storedPending()[other]).toEqual(replacement)
	})

	test('does not take a same-book entry written by another tab after a miss', () => {
		const id = bookId('a')
		const replacement = { op: 'finished', reportedAt: 20 }
		storage.set(pendingKey(id), JSON.stringify({ op: 'start', reportedAt: 10 }))
		const localStorage = globalThis.localStorage
		const getItem = (key: string) => storage.get(key) ?? null
		let firstRead = true
		localStorage.getItem = (key: string) => {
			if (key === pendingKey(id) && firstRead) {
				firstRead = false
				storage.set(key, JSON.stringify(replacement))
				return null
			}
			return getItem(key)
		}
		expect(takePendingStatus(id)).toBeUndefined()
		expect(storedPending()[id]).toEqual(replacement)
	})

	test('keeps different books pending when another tab writes during a failed send', async () => {
		const bookA = bookId('a')
		const bookB = bookId('b')
		const pending = deferred<Response>()
		fetchMock.mockReturnValueOnce(pending.promise)
		sendStatusWrite(bookB, 'start')
		storage.set(
			pendingKey(bookA),
			JSON.stringify({ op: 'finished', reportedAt: 7 }),
		)
		pending.resolve(response({ status: 500 }))
		await waitStatusWrites()
		expect(storedPending()[bookA]).toEqual({ op: 'finished', reportedAt: 7 })
		expect(storedPending()[bookB]).toMatchObject({ op: 'start' })
	})

	test('migrates and flushes legacy pending entries', async () => {
		const id = bookId('a')
		storage.set(
			legacyPendingKey,
			JSON.stringify({
				[id]: { op: 'finished', reportedAt: 25 },
			}),
		)
		fetchMock.mockResolvedValue(response())
		await flushStatusWrites()
		expect(fetchMock).toHaveBeenCalledWith(
			`/api/reading-status/${id}`,
			expect.objectContaining({
				method: 'PUT',
				body: JSON.stringify({ status: 'finished', reportedAt: 25 }),
			}),
		)
		expect(storage.has(legacyPendingKey)).toBe(false)
		expect(storage.has(pendingKey(id))).toBe(false)
	})

	test('keeps legacy entries when storing a migrated v2 entry fails', async () => {
		const id = bookId('a')
		storage.set(
			legacyPendingKey,
			JSON.stringify({ [id]: { op: 'finished', reportedAt: 25 } }),
		)
		const localStorage = globalThis.localStorage
		localStorage.setItem = () => {
			throw new Error('quota exceeded')
		}
		await flushStatusWrites()
		expect(storage.has(legacyPendingKey)).toBe(true)
	})

	test('takes, restores, and clears pending entries', async () => {
		fetchMock.mockResolvedValue(response({ status: 500 }))
		sendStatusWrite(bookId('a'), 'finished')
		await waitStatusWrites()
		const entry = takePendingStatus(bookId('a'))
		expect(entry).toMatchObject({ op: 'finished' })
		expect(storedPending()).toEqual({})
		restorePendingStatus(bookId('a'), entry)
		expect(storedPending()[bookId('a')]).toMatchObject({ op: 'finished' })
		clearPendingStatuses()
		expect(storedPending()).toEqual({})
	})
})
