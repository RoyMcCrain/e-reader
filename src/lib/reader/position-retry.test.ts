import { expect, test, vi } from 'vite-plus/test'

import { flushPositionsForRetry } from './position-retry'

test('flushes pending positions when the page is hidden at pagehide', () => {
	const flush = vi.fn(() => Promise.resolve())
	flushPositionsForRetry('pagehide', 'hidden', flush)
	expect(flush).toHaveBeenCalledOnce()
})

test('flushes pending positions while visible', () => {
	const flush = vi.fn(() => Promise.resolve())
	flushPositionsForRetry('visibilitychange', 'visible', flush)
	flushPositionsForRetry('online', 'visible', flush)
	expect(flush).toHaveBeenCalledTimes(2)
})

test('does not start another flush for hidden pages before unload', () => {
	const flush = vi.fn(() => Promise.resolve())
	flushPositionsForRetry('visibilitychange', 'hidden', flush)
	flushPositionsForRetry('online', 'hidden', flush)
	expect(flush).not.toHaveBeenCalled()
})
