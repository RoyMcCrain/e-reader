import type { BookEditRequest } from './book-edits.ts'
import {
	catalogGeneration,
	clearCatalog,
	commitCatalog,
	sessionHeader,
	strictBooksFromResponse,
} from './catalog'
import type { CloudBook } from './types'

export type SaveResult =
	| { ok: true; books: CloudBook[] }
	| { ok: false; status: number }

const messages: Record<number, string> = {
	403: 'この操作は所有者のみ行えます。ログインしているアカウントを確認してください。',
	409: '別の変更と競合しました。最新の一覧を読み込み直してから、もう一度お試しください。',
	503: '本棚の編集は現在利用できません。しばらくしてから、もう一度お試しください。',
}

export const editFailureMessage = (status: number) =>
	messages[status] ??
	'変更を保存できませんでした。入力内容を保持しているので、もう一度お試しください。'

const failedEdit = async (response: Response) => {
	const status = response.redirected ? 401 : response.status
	if (status === 401 || status === 403) clearCatalog('auth')
	if (status === 409) clearCatalog()
	await response.body?.cancel().catch(() => undefined)
	return { ok: false, status } as const
}

// Returns the committed list on success; failures keep the caller's input untouched.
export const saveBookEdit = async (
	request: BookEditRequest,
): Promise<SaveResult> => {
	const generation = catalogGeneration()
	const response = await fetch('/api/books', {
		method: 'PATCH',
		credentials: 'same-origin',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(request),
	})
	if (response.redirected || !response.ok) return failedEdit(response)
	const books = strictBooksFromResponse(
		await response.json().catch(() => undefined),
	)
	// A denial or newer commit landed while this PATCH was in flight, so its books may be stale.
	if (generation !== catalogGeneration())
		return { ok: false, status: response.status }
	if (!books) {
		clearCatalog()
		return { ok: false, status: response.status }
	}
	commitCatalog(books, response.headers.get(sessionHeader) || undefined)
	return { ok: true, books }
}
