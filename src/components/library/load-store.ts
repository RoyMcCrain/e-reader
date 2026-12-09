import { useMemo, useSyncExternalStore } from 'react'

export interface Loaded<T> {
	readonly value: T
	readonly loading: boolean
}

export interface LoadStoreOptions<T> {
	initial: T
	// Must not reject; failures are part of the value the caller returns.
	load: (signal: AbortSignal, previous: T) => Promise<T>
	// Lets an outside event (such as a catalog denial) replace the value at once.
	// The returned cleanup runs when the last subscriber leaves.
	watch?: (announce: (value: T) => void) => () => void
}

export interface LoadStore<T> {
	subscribe: (listener: () => void) => () => void
	subscriberFor: (epoch: number) => (listener: () => void) => () => void
	getSnapshot: () => Loaded<T>
	reload: () => Promise<void>
	update: (change: (value: T) => T) => void
}

interface Completion {
	readonly promise: Promise<void>
	readonly resolve: () => void
	readonly reject: (error: unknown) => void
}

const createCompletion = (): Completion => {
	let resolve!: () => void
	let reject!: (error: unknown) => void
	const promise = new Promise<void>((done, fail) => {
		resolve = done
		reject = fail
	})
	return { promise, resolve, reject }
}

// Loads only while subscribed; the last unsubscribe aborts the load and stops the watch.
export const createLoadStore = <T>({
	initial,
	load,
	watch,
}: LoadStoreOptions<T>): LoadStore<T> => {
	let snapshot: Loaded<T> = { value: initial, loading: true }
	const listeners = new Set<() => void>()
	let inFlight: AbortController | undefined
	// One completion is shared by a burst of reloads; it settles only when the owning load commits or the store stops.
	let waiting: Completion | undefined
	let stopWatch: (() => void) | undefined

	const publish = (next: Loaded<T>) => {
		snapshot = next
		for (const listener of [...listeners]) listener()
	}
	const abortInFlight = () => {
		inFlight?.abort()
		inFlight = undefined
	}
	const finishWaiting = (failure?: { error: unknown }) => {
		const completion = waiting
		waiting = undefined
		if (!failure) completion?.resolve()
		else completion?.reject(failure.error)
	}
	const announce = (value: T) => {
		abortInFlight()
		finishWaiting()
		publish({ value, loading: false })
	}
	const reload = (): Promise<void> => {
		// Without a subscriber nothing is on screen, so a late reload must not start work.
		if (listeners.size === 0) return Promise.resolve()
		abortInFlight()
		const controller = new AbortController()
		inFlight = controller
		waiting ??= createCompletion()
		const completion = waiting.promise
		if (!snapshot.loading) publish({ value: snapshot.value, loading: true })
		// React may disconnect and reconnect a subscription in the same commit.
		// Only start I/O if this request still owns the subscription afterwards.
		void Promise.resolve()
			.then(() =>
				controller.signal.aborted
					? snapshot.value
					: load(controller.signal, snapshot.value),
			)
			.then(
				(value) => {
					// A superseded load never publishes; its waiters follow the newer completion.
					if (controller.signal.aborted) return
					inFlight = undefined
					finishWaiting()
					publish({ value, loading: false })
				},
				(error: unknown) => {
					if (controller.signal.aborted) return
					inFlight = undefined
					finishWaiting({ error })
				},
			)
		return completion
	}
	const subscribe = (listener: () => void) => {
		listeners.add(listener)
		if (listeners.size === 1) {
			stopWatch = watch?.(announce)
			void reload()
		}
		return () => {
			listeners.delete(listener)
			if (listeners.size > 0) return
			abortInFlight()
			finishWaiting()
			stopWatch?.()
			stopWatch = undefined
		}
	}
	return {
		subscribe,
		// Each call returns a new subscribe identity, so React resubscribes and reloads.
		subscriberFor: () => (listener) => subscribe(listener),
		getSnapshot: () => snapshot,
		reload,
		update: (change) =>
			publish({ value: change(snapshot.value), loading: snapshot.loading }),
	}
}

// Changing `epoch` makes React unsubscribe and resubscribe, which reloads the store.
export const useLoadStore = <T>(store: LoadStore<T>, epoch = 0) => {
	const subscribe = useMemo(() => store.subscriberFor(epoch), [store, epoch])
	return useSyncExternalStore(subscribe, store.getSnapshot, store.getSnapshot)
}
