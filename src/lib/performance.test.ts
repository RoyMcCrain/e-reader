import {
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from 'vite-plus/test'

const scope = globalThis as { window?: unknown }

const loadTiming = async (search: string) => {
	scope.window = { location: { search } }
	vi.resetModules()
	return import('./performance')
}

const shioriEntries = (name: string) =>
	performance.getEntriesByName(`shiori.${name}`, 'measure')

beforeEach(() => {
	performance.clearMeasures()
})

afterEach(() => {
	delete scope.window
	vi.restoreAllMocks()
	performance.clearMeasures()
})

describe('startTiming', () => {
	test('records nothing without ?perf=1', async () => {
		const { startTiming } = await loadTiming('?perf=0')

		startTiming('catalog.fetch')()

		expect(shioriEntries('catalog.fetch')).toHaveLength(0)
	})

	test('records a shiori-prefixed measure with ?perf=1 on the initial page', async () => {
		const { startTiming } = await loadTiming('?perf=1')

		startTiming('book.hash')()

		expect(shioriEntries('book.hash')).toHaveLength(1)
	})

	test('records nothing without a window, as on the server', async () => {
		vi.resetModules()
		const { startTiming } = await import('./performance')

		expect(() => startTiming('book.hash')()).not.toThrow()
		expect(shioriEntries('book.hash')).toHaveLength(0)
	})

	test('does not record when the operation never completes', async () => {
		const { startTiming } = await loadTiming('?perf=1')

		startTiming('reader.open')

		expect(shioriEntries('reader.open')).toHaveLength(0)
	})

	test('keeps overlapping calls independent', async () => {
		const { startTiming } = await loadTiming('?perf=1')
		const first = startTiming('reader.turn.zip')
		const second = startTiming('reader.turn.zip')

		second()
		first()

		expect(shioriEntries('reader.turn.zip')).toHaveLength(2)
	})

	test('keeps at most 200 entries per name and leaves other marks alone', async () => {
		const { startTiming } = await loadTiming('?perf=1')
		performance.measure('other-app.mark', { start: 0, end: 0 })

		for (let i = 0; i < 200; i++) startTiming('reader.turn.epub')()
		expect(shioriEntries('reader.turn.epub')).toHaveLength(200)

		startTiming('reader.turn.epub')()
		expect(shioriEntries('reader.turn.epub')).toHaveLength(1)
		expect(performance.getEntriesByName('other-app.mark')).toHaveLength(1)
	})

	test('ignores a throwing performance API without changing the caller', async () => {
		const { startTiming } = await loadTiming('?perf=1')
		vi.spyOn(performance, 'measure').mockImplementation(() => {
			throw new Error('unsupported')
		})

		expect(() => startTiming('book.download')()).not.toThrow()
	})
})
