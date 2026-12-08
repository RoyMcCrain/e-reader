// Waits for a shared catalog promise without cancelling it for other consumers.
export const waitForCatalog = <T>(
	pending: Promise<T>,
	signal: AbortSignal,
): Promise<T> =>
	new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason)
		if (signal.aborted) onAbort()
		else signal.addEventListener('abort', onAbort, { once: true })
		pending.then(
			(value) => {
				signal.removeEventListener('abort', onAbort)
				resolve(value)
			},
			(error: unknown) => {
				signal.removeEventListener('abort', onAbort)
				reject(error)
			},
		)
	})
