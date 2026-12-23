export type StoredStatus = 'reading' | 'finished'
export type BookStatus = 'unread' | StoredStatus
export type ReadingStatuses = Readonly<Record<string, StoredStatus>>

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

export const parseBookStatus = (value: unknown): BookStatus | undefined =>
	value === 'unread' || value === 'reading' || value === 'finished'
		? value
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
	| { op: 'finished'; reportedAt: number }
	| { op: 'reading' | 'finished'; reportedAt?: undefined }
	| { op: 'unread' }

export const writeStatus = async (
	bookId: string,
	write: StatusWrite,
): Promise<boolean> => {
	try {
		const path = `/api/reading-status/${bookId}`
		const response =
			write.op === 'start'
				? await fetch(path, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ reportedAt: write.reportedAt }),
					})
				: write.op === 'unread'
					? await fetch(path, { method: 'DELETE', credentials: 'same-origin' })
					: await fetch(path, {
							method: 'PUT',
							credentials: 'same-origin',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({
								status: write.op,
								...(write.reportedAt === undefined
									? {}
									: { reportedAt: write.reportedAt }),
							}),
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

const pendingKey = 'shiori.reading-status.pending.v1'
const inflight = new Set<Promise<void>>()

const readPending = (): PendingStatuses => {
	try {
		const raw = globalThis.localStorage?.getItem(pendingKey)
		if (!raw) return {}
		const data: unknown = JSON.parse(raw)
		if (!isRecord(data)) return {}
		const values: PendingStatuses = {}
		for (const [bookId, item] of Object.entries(data)) {
			if (!validBookId(bookId) || !isRecord(item)) continue
			const { op, reportedAt } = item
			if (
				(op !== 'start' && op !== 'finished') ||
				typeof reportedAt !== 'number' ||
				!Number.isSafeInteger(reportedAt) ||
				reportedAt < 0
			)
				continue
			values[bookId] = { op, reportedAt }
		}
		return values
	} catch {
		return {}
	}
}

const writePending = (values: PendingStatuses) => {
	try {
		if (Object.keys(values).length === 0)
			globalThis.localStorage?.removeItem(pendingKey)
		else globalThis.localStorage?.setItem(pendingKey, JSON.stringify(values))
	} catch {
		// Pending writes are best-effort when storage is unavailable.
	}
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
	if (current.op === 'finished' && next.op === 'start') return current
	if (current.reportedAt > next.reportedAt) return current
	return next
}

const storePending = (bookId: string, entry: PendingStatus) => {
	const values = readPending()
	values[bookId] = preferredPending(values[bookId], entry)
	writePending(values)
}

const removePending = (bookId: string, entry?: PendingStatus) => {
	const values = readPending()
	if (entry && !samePending(values[bookId], entry)) return
	delete values[bookId]
	writePending(values)
}

const writeForPending = (entry: PendingStatus): StatusWrite =>
	entry.op === 'start'
		? { op: 'start', reportedAt: entry.reportedAt }
		: { op: 'finished', reportedAt: entry.reportedAt }

export const sendStatusWrite = (
	bookId: string,
	op: 'start' | 'finished',
): void => {
	const entry: PendingStatus = {
		op,
		reportedAt: Math.floor(Date.now() / 1000),
	}
	storePending(bookId, entry)
	const promise = writeStatus(bookId, writeForPending(entry))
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

export const flushStatusWrites = async (signal?: AbortSignal) => {
	for (const [bookId, entry] of Object.entries(readPending())) {
		if (signal?.aborted) return
		if (await writeStatus(bookId, writeForPending(entry)))
			removePending(bookId, entry)
	}
}

export const takePendingStatus = (bookId: string) => {
	const values = readPending()
	const entry = values[bookId]
	if (!entry) return undefined
	delete values[bookId]
	writePending(values)
	return entry
}

export const restorePendingStatus = (
	bookId: string,
	entry: PendingStatus | undefined,
) => {
	if (!entry) return
	const values = readPending()
	values[bookId] = preferredPending(values[bookId], entry)
	writePending(values)
}

export const clearPendingStatuses = () => {
	try {
		globalThis.localStorage?.removeItem(pendingKey)
	} catch {
		// Storage cleanup is best-effort.
	}
}
