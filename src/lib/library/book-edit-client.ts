import type { BookEditRequest } from './book-edits.ts'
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

const isBookList = (value: unknown): value is { books: CloudBook[] } =>
	typeof value === 'object' &&
	value !== null &&
	Array.isArray((value as { books?: unknown }).books)

// Returns the committed list on success; failures keep the caller's input untouched.
export const saveBookEdit = async (
	request: BookEditRequest,
): Promise<SaveResult> => {
	const response = await fetch('/api/books', {
		method: 'PATCH',
		credentials: 'same-origin',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(request),
	})
	if (!response.ok) {
		await response.body?.cancel()
		return { ok: false, status: response.status }
	}
	const body: unknown = await response.json()
	if (!isBookList(body)) return { ok: false, status: response.status }
	return { ok: true, books: body.books }
}
