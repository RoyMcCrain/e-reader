export interface ShellRecord {
	version: string
	at: number
	trigger: string
	ok: boolean
	error: string
	listed: number
	saved: number
	failures?: string[]
}

import { catalogDiagnostics, readCatalog } from '#lib/library/catalog'

export interface OfflineReport {
	serviceWorker: string[]
	// The last automatic save, read before the manual one replaces it.
	previousRecord: ShellRecord | null
	manualRecord: ShellRecord | null
	manualStatus: string
	cacheStorage: string[]
	storage: string[]
	opfs: string[]
	catalog: string[]
	connection: string[]
}

const shortError = (error: unknown) =>
	error instanceof Error ? error.message : String(error)

const presence = (value: unknown) => (value ? 'あり' : 'なし')

function safeScriptURL(url: string | undefined) {
	if (!url) return 'なし'
	try {
		const parsed = new URL(url)
		return `${parsed.origin}${parsed.pathname}`
	} catch {
		return '不明'
	}
}

function workerLines(
	controller: ServiceWorkerContainer['controller'],
	registration: ServiceWorkerRegistration | undefined,
) {
	const active = registration?.active?.state ?? 'なし'
	return [
		'Service Worker: 対応',
		`制御: ${safeScriptURL(controller?.scriptURL)}`,
		`稼働: ${active}`,
		`待機: ${presence(registration?.waiting)}`,
		`準備中: ${presence(registration?.installing)}`,
	]
}

async function serviceWorkerStep() {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator))
		return { lines: ['Service Worker: 非対応'], controller: null }
	try {
		const controller = navigator.serviceWorker.controller
		const registration = await navigator.serviceWorker.getRegistration('/')
		return { lines: workerLines(controller, registration), controller }
	} catch (error) {
		return { lines: [`Service Worker: ${shortError(error)}`], controller: null }
	}
}

async function manualStep(controller: ServiceWorker | null) {
	if (!controller) return { record: null, status: '制御する Worker なし' }
	if (typeof MessageChannel === 'undefined')
		return { record: null, status: 'MessageChannel: 非対応' }
	return new Promise<{ record: ShellRecord | null; status: string }>(
		(resolve) => {
			const channel = new MessageChannel()
			const timer = setTimeout(() => {
				channel.port1.close()
				channel.port2.close()
				resolve({ record: null, status: '応答なし（30秒）' })
			}, 30_000)
			channel.port1.onmessage = (event: MessageEvent<unknown>) => {
				clearTimeout(timer)
				channel.port1.close()
				channel.port2.close()
				resolve({
					record: isShellRecord(event.data) ? event.data : null,
					status: isShellRecord(event.data) ? '受信済み' : '応答形式が不正',
				})
			}
			try {
				controller.postMessage({ type: 'diagnose-shell' }, [channel.port2])
			} catch (error) {
				clearTimeout(timer)
				channel.port1.close()
				channel.port2.close()
				resolve({ record: null, status: shortError(error) })
			}
		},
	)
}

function isShellRecord(value: unknown): value is ShellRecord {
	if (!value || typeof value !== 'object') return false
	const record = value as Partial<ShellRecord>
	return [
		typeof record.version === 'string',
		typeof record.at === 'number',
		typeof record.trigger === 'string',
		typeof record.ok === 'boolean',
		typeof record.error === 'string',
		typeof record.listed === 'number',
		typeof record.saved === 'number',
	].every(Boolean)
}

// The worker keeps one record; the manual save below overwrites it.
async function previousRecordStep() {
	try {
		if (typeof caches === 'undefined') return null
		const stored = await (
			await caches.open('shiori-diagnostics-v1')
		).match('/__diagnostics/shell')
		const record: unknown = await stored?.json()
		return isShellRecord(record) ? record : null
	} catch {
		return null
	}
}

async function cacheStep() {
	try {
		if (typeof caches === 'undefined') return ['Cache Storage: 非対応']
		const lines = ['Cache Storage:']
		for (const name of await caches.keys()) {
			const cache = await caches.open(name)
			const keys = await cache.keys()
			lines.push(`${name}: ${keys.length}件`)
			if (name === 'shiori-shell-v1') {
				lines.push(
					`  / 文書: ${keys.some((key) => new URL(key.url).pathname === '/') ? 'あり' : 'なし'}`,
				)
				lines.push(
					`  WASM: ${keys.filter((key) => new URL(key.url).pathname.endsWith('.wasm')).length}件`,
				)
			}
		}
		return lines
	} catch (error) {
		return [`Cache Storage: ${shortError(error)}`]
	}
}

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`

async function storageStep() {
	try {
		if (typeof navigator === 'undefined' || !navigator.storage)
			return ['容量: 非対応', '永続化: 非対応']
		const estimate = await navigator.storage.estimate()
		const persisted = await navigator.storage.persisted()
		return [
			`使用量: ${typeof estimate.usage === 'number' ? megabytes(estimate.usage) : '不明'}`,
			`容量: ${typeof estimate.quota === 'number' ? megabytes(estimate.quota) : '不明'}`,
			`永続化: ${persisted ? 'あり' : 'なし'}`,
		]
	} catch (error) {
		return [`ストレージ: ${shortError(error)}`]
	}
}

async function opfsStep() {
	try {
		if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory)
			return ['OPFS: 非対応']
		const root = await navigator.storage.getDirectory()
		const names: string[] = []
		for await (const [name] of root.entries()) names.push(name)
		return [`OPFS: ${names.length ? names.join(', ') : '空'}`]
	} catch (error) {
		return [`OPFS: ${shortError(error)}`]
	}
}

async function loadCatalogForDiagnostics() {
	let unanswered = false
	try {
		const load = readCatalog(new AbortController().signal).catch(
			() => undefined,
		)
		let timer: ReturnType<typeof setTimeout> | undefined
		await Promise.race([
			load,
			new Promise<void>((resolve) => {
				timer = setTimeout(() => {
					unanswered = true
					resolve()
				}, 15_000)
			}),
		]).finally(() => {
			if (timer) clearTimeout(timer)
		})
	} catch {
		// Diagnostics must continue when catalog loading fails.
	}
	return unanswered
}

function storageLines(
	storage: NonNullable<ReturnType<typeof catalogDiagnostics>>['storage'],
) {
	if (!storage) return ['  保存方式: 未確認（保存領域を開いていません）']
	const lines = [
		`  保存方式: ${storage.mode === 'persisted' ? 'SQLite（端末に保存）' : 'メモリのみ（保存されません）'}`,
		`  開くのにかかった時間: ${storage.openMs} ms`,
	]
	if (storage.mode === 'memory' && storage.reason)
		lines.push(`  失敗した段階: ${storage.reason}`)
	if (storage.error) lines.push(`  エラー: ${storage.error}`)
	if (storage.mode === 'persisted' && storage.attempt > 1)
		lines.push(`  開くまでの試行: ${storage.attempt}回`)
	return lines
}

function catalogLines(
	diagnostic: ReturnType<typeof catalogDiagnostics>,
	unanswered: boolean,
) {
	const lines = ['書庫一覧:']
	if (unanswered) lines.push('  応答なし（15秒）')
	if (!diagnostic) return [...lines, '  状態: none']
	return [
		...lines,
		...storageLines(diagnostic.storage),
		...(diagnostic.retrying && diagnostic.storage
			? [`  再試行: ${diagnostic.storage.attempt + 1}回目を待機中`]
			: []),
		...(diagnostic.fallback
			? [`  途中でメモリに切替: ${diagnostic.fallback}`]
			: []),
		`  状態: ${diagnostic.collectionStatus}`,
		`  行数: ${diagnostic.rows}件 / 表示 ${diagnostic.shown}件`,
		`  読み込み中: ${diagnostic.loading ? 'はい' : 'いいえ'}`,
		`  同期エラー: ${diagnostic.error || 'なし'}`,
	]
}

async function lockLines() {
	let locks: LockManager | undefined
	try {
		locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
	} catch {
		locks = undefined
	}
	if (!locks) return ['  ロック: 非対応', '  ロック名: 非対応']
	try {
		const queried = await locks.query()
		const held = queried.held ?? []
		const pending = queried.pending ?? []
		const names = [
			...held.map((lock) => lock.name),
			...pending.map((lock) => `待ち:${lock.name}`),
		].slice(0, 8)
		return [
			`  ロック: 保持 ${held.length}件 / 待ち ${pending.length}件`,
			`  ロック名: ${names.length ? names.join(', ') : 'なし'}`,
		]
	} catch (error) {
		return [`  ロック: ${shortError(error)}`]
	}
}

async function catalogStep() {
	const unanswered = await loadCatalogForDiagnostics()
	let diagnostic: ReturnType<typeof catalogDiagnostics>
	try {
		diagnostic = catalogDiagnostics()
	} catch {
		diagnostic = undefined
	}
	return [...catalogLines(diagnostic, unanswered), ...(await lockLines())]
}

async function connectionStep() {
	try {
		if (typeof navigator === 'undefined') return ['接続: 非対応']
		return [
			`オンライン: ${navigator.onLine ? 'はい' : 'いいえ'}`,
			`Brave: ${'brave' in navigator ? 'はい' : 'いいえ'}`,
			`User-Agent: ${navigator.userAgent}`,
		]
	} catch (error) {
		return [`接続: ${shortError(error)}`]
	}
}

export async function gatherOfflineReport(): Promise<OfflineReport> {
	const sw = await serviceWorkerStep()
	const previousRecord = await previousRecordStep()
	const manual = await manualStep(sw.controller)
	return {
		serviceWorker: sw.lines,
		previousRecord,
		manualRecord: manual.record,
		manualStatus: manual.status,
		cacheStorage: await cacheStep(),
		storage: await storageStep(),
		opfs: await opfsStep(),
		catalog: await catalogStep(),
		connection: await connectionStep(),
	}
}

const recordLines = (title: string, record: ShellRecord) => [
	`${title}: ${record.ok ? '成功' : '失敗'}（${record.trigger}）`,
	`  時刻: ${new Date(record.at).toLocaleString()}`,
	`  保存数: ${record.saved}件 / 対象 ${record.listed}件`,
	`  版: ${record.version}`,
	...(record.error ? [`  エラー: ${record.error}`] : []),
	...(record.failures?.length
		? [
				`  取得できないファイル: ${record.failures.length}件`,
				...record.failures.map((failure) => `    ${failure}`),
			]
		: []),
]

export function formatOfflineReport(report: OfflineReport): string {
	const previous = report.previousRecord
		? recordLines('前回の自動保存', report.previousRecord)
		: ['前回の自動保存: 記録なし']
	const manual = report.manualRecord
		? recordLines('保存結果', report.manualRecord)
		: [`手動保存: ${report.manualStatus}`]
	return [
		...report.serviceWorker,
		...previous,
		...manual,
		...report.cacheStorage,
		...report.storage,
		...report.opfs,
		...report.catalog,
		...report.connection,
	].join('\n')
}
