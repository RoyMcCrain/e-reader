import type { BookEditRequest } from './book-edits.ts'
import {
	commitCatalog,
	reloadCatalog,
	reportCatalogDenied,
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
	if (status === 401 || status === 403) reportCatalogDenied()
	if (status === 409) void reloadCatalog()
	await response.body?.cancel().catch(() => undefined)
	return { ok: false, status } as const
}

export const saveBookEdit = async (
	request: BookEditRequest,
): Promise<SaveResult> => {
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
	if (!books) {
		void reloadCatalog()
		return { ok: false, status: response.status }
	}
	await commitCatalog(books)
	return { ok: true, books }
}
