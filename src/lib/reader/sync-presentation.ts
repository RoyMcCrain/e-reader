// フッターの読書位置表示に使う文言と例外アイコンを定義する。
export const syncStatusText = {
	saving: '端末に保存中…',
	syncing: '端末に保存しました。同期中…',
	saved: '端末に保存し、同期しました。',
	synced: '同期済み',
	kept: '端末の新しい位置を保持しました。',
	moved: '別端末の位置に移動しました。',
	pending: '同期は保留中です。',
	conflict: '同期に競合があります。',
	auth: 'ログインすると同期できます。',
} as const

export const syncPresentation = (status: string) => {
	if (status === syncStatusText.pending) return 'clock'
	if (status === syncStatusText.conflict) return 'alert'
	if (status === syncStatusText.auth) return 'login'
	return null
}
