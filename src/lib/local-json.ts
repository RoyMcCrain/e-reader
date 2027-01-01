export const readLocalJson = (key: string): unknown => {
	try {
		const stored = globalThis.localStorage?.getItem(key)
		return stored ? JSON.parse(stored) : undefined
	} catch {
		return undefined
	}
}

// Storage can be unavailable or full; callers treat persistence as best-effort.
export const writeLocalJson = (key: string, value: unknown): boolean => {
	try {
		const storage = globalThis.localStorage
		if (!storage) return false
		storage.setItem(key, JSON.stringify(value))
		return true
	} catch {
		return false
	}
}
