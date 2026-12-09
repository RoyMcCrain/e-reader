import { expect, test, vi } from 'vite-plus/test'

import { createLoadStore } from './load-store'

const deferred = <T>() => {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

const settle = () => new Promise<void>((done) => setTimeout(done, 0))

test('loads while subscribed and commits the result', async () => {
	const pending = deferred<string>()
	const store = createLoadStore({
		initial: 'empty',
		load: () => pending.promise,
	})
	const stop = store.subscribe(vi.fn())
	expect(store.getSnapshot()).toEqual({ value: 'empty', loading: true })
	pending.resolve('books')
	await settle()
	expect(store.getSnapshot()).toEqual({ value: 'books', loading: false })
	stop()
})

test('unsubscribing aborts the pending load and drops its result', async () => {
	const pending = deferred<string>()
	const signals: AbortSignal[] = []
	const store = createLoadStore({
		initial: 'empty',
		load: (signal) => {
			signals.push(signal)
			return pending.promise
		},
	})
	const stop = store.subscribe(vi.fn())
	await Promise.resolve()
	stop()
	pending.resolve('books')
	await settle()
	expect(signals[0]?.aborted).toBe(true)
	expect(store.getSnapshot()).toEqual({ value: 'empty', loading: true })
})

test('reload waiters resolve only after the latest load commits, even if a superseded loader never settles', async () => {
	const stale = deferred<string>()
	const middle = deferred<string>()
	const latest = deferred<string>()
	const loads = [stale.promise, middle.promise, latest.promise]
	const store = createLoadStore({
		initial: 'empty',
		load: () => loads.shift() ?? latest.promise,
	})
	const stop = store.subscribe(vi.fn())
	await Promise.resolve()
	let firstSettled = false
	const first = store.reload().then(() => {
		firstSettled = true
	})
	await settle()
	const second = store.reload()
	await settle()
	expect(firstSettled).toBe(false)
	latest.resolve('new')
	await settle()
	expect(firstSettled).toBe(true)
	await Promise.all([first, second])
	stale.resolve('old')
	middle.resolve('superseded')
	await settle()
	expect(store.getSnapshot()).toEqual({ value: 'new', loading: false })
	stop()
})

test('a denial commits the given value and stops the pending load', async () => {
	const pending = deferred<string>()
	const signals: AbortSignal[] = []
	let deny: ((value: string) => void) | undefined
	const store = createLoadStore({
		initial: 'empty',
		load: (signal) => {
			signals.push(signal)
			return pending.promise
		},
		watch: (announce) => {
			deny = announce
			return () => {}
		},
	})
	const stop = store.subscribe(vi.fn())
	await Promise.resolve()
	deny?.('denied')
	pending.resolve('books')
	await settle()
	expect(signals[0]?.aborted).toBe(true)
	expect(store.getSnapshot()).toEqual({ value: 'denied', loading: false })
	stop()
})
