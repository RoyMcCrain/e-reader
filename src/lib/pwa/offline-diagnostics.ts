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

export interface OfflineReport {
	serviceWorker: string[]
	// The last automatic save, read before the manual one replaces it.
	previousRecord: ShellRecord | null
	manualRecord: ShellRecord | null
	manualStatus: string
	cacheStorage: string[]
	storage: string[]
	opfs: string[]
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
		...report.connection,
	].join('\n')
}
