import type { LibraryListError } from '#components/library/library-screen'
import type { CloudBook } from '#lib/library/types'

export interface LibraryStateProps {
	loading: boolean
	listError: LibraryListError
	retry: () => void
	books?: CloudBook[]
}

export const LibraryState = ({
	loading,
	listError,
	retry,
	books,
}: LibraryStateProps) => {
	if (loading) return <p>本を確認しています…</p>
	if (listError === 'auth')
		return (
			<p>
				本を読むにはログインが必要です。{' '}
				<a href="https://reader.rrrr.dev/">ログイン</a>
			</p>
		)
	if (listError) {
		const message =
			listError === 'unavailable'
				? '本は現在利用できません。'
				: '本を確認できませんでした。'
		return (
			<div>
				<p>{message}</p>
				<button onClick={retry}>再試行</button>
			</div>
		)
	}
	return books?.length === 0 ? <p>本はありません。</p> : null
}
