export type StoredStatus = 'reading' | 'finished'
export type BookStatus = 'unread' | StoredStatus
export type ReadingStatuses = Readonly<Record<string, StoredStatus>>

export const statusLabels: Record<BookStatus, string> = {
	unread: '未読',
	reading: '途中',
	finished: '完了',
}

export const statusFilterOptions = [
	{ value: 'all', label: 'すべて' },
	{ value: 'unread', label: '未読' },
	{ value: 'reading', label: '途中' },
	{ value: 'finished', label: '完了' },
] as const
export type StatusFilter = (typeof statusFilterOptions)[number]['value']

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

const validBookId = (value: unknown): value is string =>
	typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)

export const parseStatusFilter = (value: unknown): StatusFilter | undefined =>
	statusFilterOptions.some((option) => option.value === value)
		? (value as StatusFilter)
		: undefined

export const parseStatuses = (data: unknown): ReadingStatuses | undefined => {
	if (!isRecord(data) || !Array.isArray(data.statuses)) return undefined
	const statuses: Record<string, StoredStatus> = {}
	for (const item of data.statuses as unknown[]) {
		if (!isRecord(item)) continue
		const { bookId, status } = item
		if (!validBookId(bookId)) continue
		if (status !== 'reading' && status !== 'finished') continue
		statuses[bookId] = status
	}
	return statuses
}

export const statusOf = (
	statuses: ReadingStatuses | undefined,
	bookId: string,
): BookStatus => statuses?.[bookId] ?? 'unread'

export const countStatuses = (
	books: readonly { id: string }[],
	statuses: ReadingStatuses,
) => {
	const counts = { unread: 0, reading: 0, finished: 0 }
	for (const book of books) counts[statusOf(statuses, book.id)] += 1
	return counts
}

export const fetchStatuses = async (signal?: AbortSignal) => {
	try {
		const response = await fetch('/api/reading-status', {
			credentials: 'same-origin',
			signal,
		})
		if (!response.ok) {
			// Unread bodies keep network requests in flight and block networkidle.
			await response.body?.cancel()
			return {
				ok: false as const,
				denied: response.status === 401 || response.status === 403,
			}
		}
		const statuses = parseStatuses(await response.json())
		return statuses
			? { ok: true as const, statuses }
			: { ok: false as const, denied: false }
	} catch {
		return { ok: false as const, denied: false }
	}
}

export type StatusWrite =
	| { op: 'start'; reportedAt: number }
	| { op: StoredStatus; reportedAt?: number }
	| { op: 'unread' }

const statusRequest = (write: StatusWrite): RequestInit => {
	if (write.op === 'unread') return { method: 'DELETE' }
	if (write.op === 'start')
		return {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ reportedAt: write.reportedAt }),
		}
	return {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ status: write.op, reportedAt: write.reportedAt }),
	}
}

export const writeStatus = async (
	bookId: string,
	write: StatusWrite,
): Promise<boolean> => {
	try {
		const path = `/api/reading-status/${bookId}`
		const response = await fetch(path, {
			credentials: 'same-origin',
			...statusRequest(write),
		})
		if (!response.ok) {
			await response.body?.cancel()
			return false
		}
		return true
	} catch {
		return false
	}
}

interface PendingStatus {
	op: 'start' | 'finished'
	reportedAt: number
}

type PendingStatuses = Record<string, PendingStatus>

const pendingPrefix = 'shiori.reading-status.pending.v2.'
const legacyPendingKey = 'shiori.reading-status.pending.v1'
const pendingKeyFor = (bookId: string) => `${pendingPrefix}${bookId}`
const inflight = new Set<Promise<void>>()

const parsePending = (item: unknown): PendingStatus | undefined => {
	if (!isRecord(item)) return undefined
	const { op, reportedAt } = item
	if (
		(op !== 'start' && op !== 'finished') ||
		typeof reportedAt !== 'number' ||
		!Number.isSafeInteger(reportedAt) ||
		reportedAt < 0
	)
		return undefined
	return { op, reportedAt }
}

const readPendingEntry = (bookId: string) => {
	try {
		const raw = globalThis.localStorage?.getItem(pendingKeyFor(bookId))
		return raw ? parsePending(JSON.parse(raw) as unknown) : undefined
	} catch {
		return undefined
	}
}

const pendingFromKey = (key: string) => {
	if (!key.startsWith(pendingPrefix)) return undefined
	const bookId = key.slice(pendingPrefix.length)
	if (!validBookId(bookId)) return undefined
	const entry = readPendingEntry(bookId)
	return entry ? ([bookId, entry] as const) : undefined
}

const readPending = (): PendingStatuses => {
	const values: PendingStatuses = {}
	try {
		const storage = globalThis.localStorage
		if (!storage) return values
		for (let index = 0; index < storage.length; index += 1) {
			const key = storage.key(index)
			if (!key) continue
			const pending = pendingFromKey(key)
			if (pending) values[pending[0]] = pending[1]
		}
	} catch {
		return values
	}
	return values
}

const samePending = (
	left: PendingStatus | undefined,
	right: PendingStatus | undefined,
) => left?.op === right?.op && left?.reportedAt === right?.reportedAt

const preferredPending = (
	current: PendingStatus | undefined,
	next: PendingStatus,
) => {
	if (!current) return next
	if (current.op !== next.op) return current.op === 'finished' ? current : next
	return current.reportedAt > next.reportedAt ? current : next
}

const storePending = (bookId: string, entry: PendingStatus) => {
	try {
		const storage = globalThis.localStorage
		if (!storage) return false
		const current = readPendingEntry(bookId)
		storage.setItem(
			pendingKeyFor(bookId),
			JSON.stringify(preferredPending(current, entry)),
		)
		return true
	} catch {
		// Pending writes are best-effort when storage is unavailable.
		return false
	}
}

const removePending = (bookId: string, entry?: PendingStatus) => {
	try {
		const current = readPendingEntry(bookId)
		if (entry && !samePending(current, entry)) return
		globalThis.localStorage?.removeItem(pendingKeyFor(bookId))
	} catch {
		// Pending writes are best-effort when storage is unavailable.
	}
}

const migrateLegacyEntries = (data: unknown) => {
	if (!isRecord(data)) return true
	let storedAll = true
	for (const [bookId, item] of Object.entries(data)) {
		if (!validBookId(bookId)) continue
		const entry = parsePending(item)
		if (entry && !storePending(bookId, entry)) storedAll = false
	}
	return storedAll
}

const migrateLegacyPending = () => {
	try {
		const storage = globalThis.localStorage
		const raw = storage?.getItem(legacyPendingKey)
		if (!storage || !raw) return
		if (migrateLegacyEntries(JSON.parse(raw) as unknown))
			storage.removeItem(legacyPendingKey)
	} catch {
		// Leave legacy data in place if storage is unavailable or malformed.
	}
}

export const sendStatusWrite = (
	bookId: string,
	op: 'start' | 'finished',
): void => {
	const entry: PendingStatus = {
		op,
		reportedAt: Math.floor(Date.now() / 1000),
	}
	storePending(bookId, entry)
	const promise = writeStatus(bookId, entry)
		.then((written) => {
			if (written) removePending(bookId, entry)
		})
		.finally(() => {
			inflight.delete(promise)
		})
	inflight.add(promise)
}

export const waitStatusWrites = async () => {
	await Promise.allSettled([...inflight])
}

const flush = async (signal?: AbortSignal) => {
	migrateLegacyPending()
	for (const [bookId, entry] of Object.entries(readPending())) {
		if (signal?.aborted) return
		if (!samePending(readPendingEntry(bookId), entry)) continue
		if (await writeStatus(bookId, entry)) removePending(bookId, entry)
	}
}

export const flushStatusWrites = (signal?: AbortSignal) => {
	const promise = flush(signal).finally(() => {
		inflight.delete(promise)
	})
	inflight.add(promise)
	return promise
}

export const takePendingStatus = (bookId: string) => {
	const entry = readPending()[bookId]
	if (entry) removePending(bookId, entry)
	return entry
}

export const restorePendingStatus = (
	bookId: string,
	entry: PendingStatus | undefined,
) => {
	if (entry) storePending(bookId, entry)
}

export const clearPendingStatuses = () => {
	try {
		const storage = globalThis.localStorage
		if (!storage) return
		const keys: string[] = []
		for (let index = 0; index < storage.length; index += 1) {
			const key = storage.key(index)
			if (key?.startsWith(pendingPrefix)) keys.push(key)
		}
		for (const key of keys) storage.removeItem(key)
		storage.removeItem(legacyPendingKey)
	} catch {
		// Storage cleanup is best-effort.
	}
}
