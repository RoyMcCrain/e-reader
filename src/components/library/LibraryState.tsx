import type { LibraryListError } from '#components/library/library-screen'
import type { CloudBook } from '#lib/library/types'

import styles from '#components/library/Library.module.css'

export interface LibraryStateProps {
	loading: boolean
	listError: LibraryListError
	listNotice?: LibraryListError
	retry: () => void
	books?: CloudBook[]
}

const BlockingState = ({
	listError,
	retry,
}: Pick<LibraryStateProps, 'listError' | 'retry'>) => {
	if (listError === 'auth')
		return (
			<p>
				本を読むにはログインが必要です。{' '}
				<a href="https://reader.rrrr.dev/">ログイン</a>
			</p>
		)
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

const CatalogNotice = ({
	listNotice,
	retry,
}: Pick<LibraryStateProps, 'listNotice' | 'retry'>) => (
	<output className={styles.listNotice}>
		<p>
			{listNotice === 'auth'
				? 'ログインが切れています。保存済みの一覧を表示しています。'
				: '最新の一覧を確認できませんでした。保存済みの一覧を表示しています。'}
		</p>
		{listNotice === 'auth' ? (
			<a href="https://reader.rrrr.dev/">ログイン</a>
		) : (
			<button onClick={retry}>再試行</button>
		)}
	</output>
)

export const LibraryState = ({
	loading,
	listError,
	listNotice,
	retry,
	books,
}: LibraryStateProps) => {
	if (loading) return <p>本を確認しています…</p>
	if (listError) return <BlockingState listError={listError} retry={retry} />
	if (listNotice) return <CatalogNotice listNotice={listNotice} retry={retry} />
	return books?.length === 0 ? <p>本はありません。</p> : null
}
