const MAX_BOOKS = 200

export const validBookId = (value: unknown): value is string =>
	typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value)

export const readLocalBookRecords = <T>(
	storageKey: string,
	validRecord: (value: unknown) => value is T,
): Record<string, T> => {
	try {
		const stored = globalThis.localStorage?.getItem(storageKey)
		const parsed: unknown = stored ? JSON.parse(stored) : {}
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
			return {}
		return Object.fromEntries(
			Object.entries(parsed).filter(
				([key, value]) => validBookId(key) && validRecord(value),
			),
		)
	} catch {
		return {}
	}
}

// Oldest first; ties keep insertion order, so the book just written survives.
export const writeLocalBookRecords = <T extends { updatedAt: number }>(
	storageKey: string,
	records: Record<string, T>,
) => {
	const entries = Object.entries(records).sort(
		([, left], [, right]) => left.updatedAt - right.updatedAt,
	)
	try {
		globalThis.localStorage?.setItem(
			storageKey,
			JSON.stringify(Object.fromEntries(entries.slice(-MAX_BOOKS))),
		)
	} catch {
		// Storage can be disabled or full; callers keep their primary record.
	}
}
