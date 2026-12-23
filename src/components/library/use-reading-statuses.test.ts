import { expect, test, vi } from 'vite-plus/test'

import { notifyCatalogDenied } from '#lib/library/catalog-access'
import type { ReadingStatuses } from '#lib/library/reading-status'

import {
	createReadingStatusStore,
	updateReadingStatus,
	type ReadingStatusDeps,
	type StatusMutationControls,
} from './use-reading-statuses'

const bookId = (letter: string) => letter.repeat(64)
const settle = () => new Promise<void>((done) => setTimeout(done, 0))

const deferred = <T>() => {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

const deps = (
	overrides: Partial<ReadingStatusDeps> = {},
): ReadingStatusDeps => ({
	waitWrites: vi.fn().mockResolvedValue(undefined),
	flushWrites: vi.fn().mockResolvedValue(undefined),
	fetchAll: vi.fn().mockResolvedValue({ ok: true, statuses: {} }),
	write: vi.fn().mockResolvedValue(true),
	takePending: vi.fn().mockReturnValue(undefined),
	restorePending: vi.fn(),
	...overrides,
})

const loadStore = async (
	store: ReturnType<typeof createReadingStatusStore>,
) => {
	const stop = store.subscribe(vi.fn())
	await settle()
	return stop
}

test('load waits and flushes writes before fetching statuses', async () => {
	const events: string[] = []
	const testDeps = deps({
		waitWrites: vi.fn(async () => {
			events.push('wait')
		}),
		flushWrites: vi.fn(async () => {
			events.push('flush')
		}),
		fetchAll: vi.fn(async () => {
			events.push('fetch')
			return { ok: true as const, statuses: {} }
		}),
	})
	const store = createReadingStatusStore(testDeps)
	const stop = await loadStore(store)
	expect(events).toEqual(['wait', 'flush', 'fetch'])
	expect(store.getSnapshot().value).toEqual({ statuses: {}, failed: false })
	stop()
})

test('a denied fetch drops statuses while other failures keep them', async () => {
	const statuses: ReadingStatuses = { [bookId('a')]: 'finished' }
	let result: Awaited<ReturnType<ReadingStatusDeps['fetchAll']>> = {
		ok: true,
		statuses,
	}
	const testDeps = deps({ fetchAll: vi.fn(async () => result) })
	const store = createReadingStatusStore(testDeps)
	const stop = await loadStore(store)
	expect(store.getSnapshot().value.statuses).toEqual(statuses)

	result = { ok: false, denied: false }
	await store.reload()
	expect(store.getSnapshot().value).toEqual({ statuses, failed: true })

	result = { ok: false, denied: true }
	await store.reload()
	expect(store.getSnapshot().value).toEqual({ failed: true })
	stop()
})

test('catalog denial drops statuses immediately', async () => {
	const statuses: ReadingStatuses = { [bookId('a')]: 'reading' }
	const store = createReadingStatusStore(
		deps({
			fetchAll: vi.fn().mockResolvedValue({ ok: true, statuses }),
		}),
	)
	const stop = await loadStore(store)
	expect(store.getSnapshot().value.statuses).toEqual(statuses)
	notifyCatalogDenied()
	expect(store.getSnapshot().value).toEqual({ failed: true })
	stop()
})

const mutationControls = (
	store: ReturnType<typeof createReadingStatusStore>,
) => {
	let savingIds = new Set<string>()
	let error = ''
	const controls: StatusMutationControls = {
		view: () => store.getSnapshot().value,
		get savingIds() {
			return savingIds
		},
		markSaving: (id) => {
			savingIds = new Set(savingIds).add(id)
		},
		unmarkSaving: (id) => {
			const next = new Set(savingIds)
			next.delete(id)
			savingIds = next
		},
		setError: (value) => {
			error = value
		},
		store,
	}
	return { controls, error: () => error, savingIds: () => savingIds }
}

test('setStatus keeps the new value after a successful write', async () => {
	const testDeps = deps()
	const store = createReadingStatusStore(testDeps)
	const statuses: ReadingStatuses = { [bookId('a')]: 'reading' }
	store.update((current) => ({ ...current, statuses }))
	const { controls, error } = mutationControls(store)

	await updateReadingStatus(controls, bookId('a'), 'finished', testDeps)

	expect(testDeps.write).toHaveBeenCalledWith(bookId('a'), { op: 'finished' })
	expect(store.getSnapshot().value.statuses).toEqual({
		[bookId('a')]: 'finished',
	})
	expect(error()).toBe('')
	expect(controls.savingIds.has(bookId('a'))).toBe(false)
})

test('setStatus rolls back the book and pending write after a failure', async () => {
	const pending = { op: 'finished' as const, reportedAt: 10 }
	const testDeps = deps({
		write: vi.fn().mockResolvedValue(false),
		takePending: vi.fn().mockReturnValue(pending),
	})
	const store = createReadingStatusStore(testDeps)
	store.update((current) => ({
		...current,
		statuses: { [bookId('a')]: 'reading' },
	}))
	const { controls, error } = mutationControls(store)

	await updateReadingStatus(controls, bookId('a'), 'unread', testDeps)

	expect(store.getSnapshot().value.statuses).toEqual({
		[bookId('a')]: 'reading',
	})
	expect(testDeps.restorePending).toHaveBeenCalledWith(bookId('a'), pending)
	expect(error()).toBe('読書状態を保存できませんでした。')
})

test('a second setStatus for a saving book does nothing', async () => {
	const pendingWrite = deferred<boolean>()
	const testDeps = deps({ write: vi.fn(() => pendingWrite.promise) })
	const store = createReadingStatusStore(testDeps)
	store.update((current) => ({
		...current,
		statuses: { [bookId('a')]: 'reading' },
	}))
	const { controls } = mutationControls(store)

	const first = updateReadingStatus(controls, bookId('a'), 'finished', testDeps)
	await updateReadingStatus(controls, bookId('a'), 'unread', testDeps)

	expect(testDeps.write).toHaveBeenCalledTimes(1)
	expect(store.getSnapshot().value.statuses).toEqual({
		[bookId('a')]: 'finished',
	})
	pendingWrite.resolve(true)
	await first
})
