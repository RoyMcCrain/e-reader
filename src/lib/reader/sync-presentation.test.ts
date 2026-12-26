import { describe, expect, test } from 'vite-plus/test'

import { syncPresentation, syncStatusText } from '#lib/reader/sync-presentation'

describe('sync presentation', () => {
	test('通常の保存・同期状態は表示しない', () => {
		expect(syncPresentation(syncStatusText.saving)).toBeNull()
		expect(syncPresentation(syncStatusText.syncing)).toBeNull()
		expect(syncPresentation(syncStatusText.saved)).toBeNull()
		expect(syncPresentation(syncStatusText.synced)).toBeNull()
		expect(syncPresentation(syncStatusText.moved)).toBeNull()
		expect(syncPresentation(syncStatusText.kept)).toBeNull()
	})

	test('保留・競合・未ログインは対応するアイコンになる', () => {
		expect(syncPresentation(syncStatusText.pending)).toBe('clock')
		expect(syncPresentation(syncStatusText.conflict)).toBe('alert')
		expect(syncPresentation(syncStatusText.auth)).toBe('login')
	})

	test('空・エラー・未知の文言は表示しない', () => {
		for (const status of [
			'',
			'読書位置を保存できません。',
			'端末内の読書位置を利用できません。',
			'保存した位置を開けず、先頭から表示しています。',
			'なにか未知の文言',
		])
			expect(syncPresentation(status)).toBeNull()
	})
})
