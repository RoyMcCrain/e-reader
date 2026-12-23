import { beforeEach, expect, test, vi } from 'vite-plus/test'

import { createStatusReporter } from './status-reporter'

const sendStatusWrite = vi.hoisted(() => vi.fn())

vi.mock('#lib/library/reading-status', () => ({ sendStatusWrite }))

const bookId = 'a'.repeat(64)

beforeEach(() => {
	sendStatusWrite.mockClear()
})

test('sends start once for progress reports', () => {
	const reporter = createStatusReporter(bookId)
	reporter.report(false)
	reporter.report(false)
	expect(sendStatusWrite).toHaveBeenCalledTimes(1)
	expect(sendStatusWrite).toHaveBeenLastCalledWith(bookId, 'start')
})

test('sends finished once and suppresses later reports', () => {
	const reporter = createStatusReporter(bookId)
	reporter.report(false)
	reporter.report(true)
	reporter.report(false)
	reporter.report(true)
	expect(sendStatusWrite).toHaveBeenCalledTimes(2)
	expect(sendStatusWrite).toHaveBeenNthCalledWith(1, bookId, 'start')
	expect(sendStatusWrite).toHaveBeenNthCalledWith(2, bookId, 'finished')
})

test('does not send start when the first report is already the end', () => {
	const reporter = createStatusReporter(bookId)
	reporter.report(true)
	expect(sendStatusWrite).toHaveBeenCalledTimes(1)
	expect(sendStatusWrite).toHaveBeenLastCalledWith(bookId, 'finished')
})
