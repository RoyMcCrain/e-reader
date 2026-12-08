import {
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from 'vite-plus/test'

import type { CloudBook } from './types'

const id = 'a'.repeat(64)
const book: CloudBook = { id, name: 'A.epub', format: 'epub', size: 4 }
const edited: CloudBook = { ...book, genre: 'novel' }
const other: CloudBook = { ...book, id: 'b'.repeat(64), name: 'B.epub' }

interface FakeServer {
	status: number
	stamp?: string
	books?: unknown[]
	body?: unknown
}

let server: FakeServer
let methods: string[]
let networkDown: boolean

const sessionHeaders = (): Record<string, string> =>
	server.stamp === undefined ? {} : { 'X-Library-Session': server.stamp }

const respond = (method: string) =>
	method === 'HEAD'
		? new Response(null, { status: server.status, headers: sessionHeaders() })
		: Response.json(server.body ?? { books: server.books }, {
				status: server.status,
				headers: sessionHeaders(),
			})

const fakeFetch = vi.fn(
	async (_input: RequestInfo | URL, init?: RequestInit) => {
		const method = init?.method ?? 'GET'
		methods.push(method)
		if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
		if (networkDown) throw new TypeError('network down')
		return respond(method)
	},
)

// Each test gets a fresh module so the browser-only client starts empty.
const loadCatalog = async () => {
	vi.resetModules()
	return import('./catalog')
}

const signal = () => new AbortController().signal

describe('readCatalog', () => {
	beforeEach(() => {
		server = { status: 200, stamp: 'session-a', books: [book] }
		methods = []
		networkDown = false
		vi.stubGlobal('window', {})
		vi.stubGlobal('fetch', fakeFetch)
		// Any storage access throws, so a passing read proves the cache never uses storage.
		const storageTrap = new Proxy(
			{},
			{
				get: () => {
					throw new Error('storage touched')
				},
			},
		)
		vi.stubGlobal('localStorage', storageTrap)
		vi.stubGlobal('sessionStorage', storageTrap)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	test('reuses a fresh list after HEAD confirms the same session, without another list GET', async () => {
		const { readCatalog } = await loadCatalog()
		const first = await readCatalog(signal())
		const second = await readCatalog(signal())
		expect(first).toEqual({ ok: true, books: [book] })
		expect(second).toEqual({ ok: true, books: [book] })
		expect(methods).toEqual(['GET', 'HEAD'])
	})

	test('simultaneous readers share the same cold catalog GET', async () => {
		const { readCatalog } = await loadCatalog()
		const reads = await Promise.all([
			readCatalog(signal()),
			readCatalog(signal()),
		])
		expect(reads).toEqual(Array(2).fill({ ok: true, books: [book] }))
		expect(methods).toEqual(['GET'])
	})

	test('simultaneous readers share one unstamped GET outcome', async () => {
		const { readCatalog } = await loadCatalog()
		server = { status: 200, books: [book] }
		const reads = await Promise.all([
			readCatalog(signal()),
			readCatalog(signal()),
		])
		expect(reads).toEqual(Array(2).fill({ ok: true, books: [book] }))
		expect(methods).toEqual(['GET'])
	})

	test('fetches a fresh list when HEAD reports a different session stamp', async () => {
		const { readCatalog } = await loadCatalog()
		await readCatalog(signal())
		server = { status: 200, stamp: 'session-b', books: [other] }
		const result = await readCatalog(signal())
		expect(result).toEqual({ ok: true, books: [other] })
		expect(methods).toEqual(['GET', 'HEAD', 'GET'])
	})

	test('never reuses a list that came without a session stamp', async () => {
		const { readCatalog } = await loadCatalog()
		server = { status: 200, books: [book] }
		await readCatalog(signal())
		await readCatalog(signal())
		expect(methods).toEqual(['GET', 'GET'])
	})

	test('clears the cached list on an auth denial so the next read cannot show it', async () => {
		const { readCatalog } = await loadCatalog()
		await readCatalog(signal())
		server = { status: 401, stamp: 'session-a', books: [] }
		expect(await readCatalog(signal())).toEqual({ ok: false, error: 'auth' })
		server = { status: 200, stamp: 'session-a', books: [book] }
		methods = []
		expect(await readCatalog(signal())).toEqual({ ok: true, books: [book] })
		expect(methods).toEqual(['GET'])
	})

	test('reports offline instead of a stale list when HEAD and GET both fail', async () => {
		const { readCatalog } = await loadCatalog()
		await readCatalog(signal())
		networkDown = true
		expect(await readCatalog(signal())).toEqual({ ok: false, error: 'offline' })
	})

	test('keeps a list read that started before a commit from overwriting it', async () => {
		const { readCatalog, commitCatalog } = await loadCatalog()
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				if (init?.method === 'HEAD')
					return new Response(null, {
						headers: { 'X-Library-Session': 'session-b' },
					})
				await gate
				return Response.json(
					{ books: [book] },
					{ headers: { 'X-Library-Session': 'session-a' } },
				)
			}),
		)
		const pending = readCatalog(signal())
		commitCatalog([edited], 'session-b')
		release()
		await pending
		expect(await readCatalog(signal())).toEqual({ ok: true, books: [edited] })
	})

	test('an aborted read rejects and leaves nothing cached', async () => {
		const { readCatalog } = await loadCatalog()
		const controller = new AbortController()
		controller.abort()
		await expect(readCatalog(controller.signal)).rejects.toThrow()
		methods = []
		await readCatalog(signal())
		expect(methods).toEqual(['GET'])
	})

	test('treats a malformed list body as offline', async () => {
		const { readCatalog } = await loadCatalog()
		server = { status: 200, stamp: 'session-a', body: { nope: true } }
		expect(await readCatalog(signal())).toEqual({ ok: false, error: 'offline' })
	})
})

describe('readCatalog failure handling', () => {
	beforeEach(() => {
		server = { status: 200, stamp: 'session-a', books: [book] }
		methods = []
		networkDown = false
		vi.stubGlobal('window', {})
		vi.stubGlobal('fetch', fakeFetch)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	test('a warm HEAD auth denial fails closed without a list GET', async () => {
		const { readCatalog } = await loadCatalog()
		await readCatalog(signal())
		server = { status: 401, stamp: 'session-a', books: [] }
		methods = []
		expect(await readCatalog(signal())).toEqual({ ok: false, error: 'auth' })
		expect(methods).toEqual(['HEAD'])
	})

	test('a warm HEAD network error fails closed without a list GET', async () => {
		const { readCatalog } = await loadCatalog()
		await readCatalog(signal())
		networkDown = true
		methods = []
		expect(await readCatalog(signal())).toEqual({ ok: false, error: 'offline' })
		expect(methods).toEqual(['HEAD'])
	})

	test('an expired list is not reused even when the next request is denied', async () => {
		const { readCatalog } = await loadCatalog()
		const now = Date.now()
		vi.spyOn(Date, 'now').mockReturnValue(now)
		await readCatalog(signal())
		vi.spyOn(Date, 'now').mockReturnValue(now + 30_001)
		server = { status: 401, stamp: 'session-a', books: [] }
		methods = []
		expect(await readCatalog(signal())).toEqual({ ok: false, error: 'auth' })
		expect(methods).toEqual(['GET'])
	})

	test('a slow HEAD cannot return the previous session after a fresh GET observed a switch', async () => {
		const { readCatalog } = await loadCatalog()
		const now = Date.now()
		const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
		await readCatalog(signal())
		let finishHead!: (response: Response) => void
		fakeFetch.mockImplementationOnce(
			() =>
				new Promise<Response>((resolve) => {
					finishHead = resolve
				}),
		)
		const older = readCatalog(signal())
		clock.mockReturnValue(now + 30_001)
		server = { status: 200, stamp: 'session-b', books: [other] }
		await readCatalog(signal())
		finishHead(
			new Response(null, { headers: { 'X-Library-Session': 'session-a' } }),
		)
		expect(await older).toEqual({ ok: true, books: [other] })
	})

	test('an older read cannot deliver a list after a warm HEAD denial', async () => {
		const { readCatalog } = await loadCatalog()
		await readCatalog(signal())
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		let heads = 0
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				const method = init?.method ?? 'GET'
				methods.push(method)
				if (method === 'GET')
					return Response.json(
						{ books: [other] },
						{ headers: { 'X-Library-Session': 'session-b' } },
					)
				heads += 1
				if (heads === 1) {
					await gate
					return new Response(null, {
						headers: { 'X-Library-Session': 'session-a' },
					})
				}
				return new Response(null, { status: 401 })
			}),
		)
		methods = []
		const older = readCatalog(signal())
		expect(await readCatalog(signal())).toEqual({ ok: false, error: 'auth' })
		release()
		expect(await older).toEqual({ ok: false, error: 'auth' })
		expect(methods).toEqual(['HEAD', 'HEAD'])
	})
})
