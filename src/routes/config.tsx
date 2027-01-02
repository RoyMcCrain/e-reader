import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'

import { OfflineDiagnostics } from '#components/config/OfflineDiagnostics'
import { CurrentBookEditor } from '#components/library/CurrentBookEditor'
import { useReaderApp } from '#components/providers/ReaderProvider'
import { Icon } from '#components/reader/Icon'
import { parseSeriesName } from '#lib/library/metadata'
import { DEFAULT_SETTINGS, type ReaderSettings } from '#lib/reader/preferences'

import styles from '#routes/config.module.css'

type SeriesOrigin = '/' | '/bookshelf' | '/history'

const isSeriesOrigin = (value: unknown): value is SeriesOrigin =>
	value === '/' || value === '/bookshelf' || value === '/history'

export const Route = createFileRoute('/config')({
	validateSearch: (search: Record<string, unknown>) => ({
		from:
			search.from === '/bookshelf' ||
			search.from === '/bookshelf/series' ||
			search.from === '/history'
				? search.from
				: undefined,
		name:
			search.from === '/bookshelf/series'
				? parseSeriesName(search.name)
				: undefined,
		origin:
			search.from === '/bookshelf/series' && isSeriesOrigin(search.origin)
				? search.origin
				: undefined,
	}),
	component: Config,
})

interface NumericSettingProps {
	label: string
	field: keyof ReaderSettings
	min: number
	max: number
	step: number
	unit: string
	value: number
	onChange: (field: keyof ReaderSettings, value: number) => void
}

const NumericSetting = ({
	label,
	field,
	min,
	max,
	step,
	unit,
	value,
	onChange,
}: NumericSettingProps) => {
	const [draftState, setDraftState] = useState({
		value,
		draft: String(value),
		edited: false,
	})
	if (draftState.value !== value)
		setDraftState({ value, draft: String(value), edited: false })
	const draft = draftState.draft
	const commit = () => {
		const parsed = Number(draft)
		const next =
			draft.trim() && Number.isFinite(parsed)
				? Math.min(max, Math.max(min, parsed))
				: value
		// 余白タブでは表示値が対象の平均なので、入力せずに通過しただけでは
		// 書き込まない。実際に入力したときは表示と同じ値でもそろえるために
		// 書き込む。空欄のままでは表示値へ戻すだけで書き込まない。
		if (draftState.edited && draft.trim() && Number.isFinite(parsed))
			onChange(field, next)
		setDraftState({ value: next, draft: String(next), edited: false })
	}
	const touchDrag = useRef<{ startX: number; engaged: boolean } | null>(null)
	return (
		<div className={styles.numericSetting}>
			<label htmlFor={`setting-${field}`}>{label}</label>
			<div className={styles.control}>
				<input
					id={`setting-${field}`}
					type="range"
					min={min}
					max={max}
					step={step}
					value={value}
					onPointerDown={(event) => {
						// タッチだけを判定対象にし、マウスやペンの押下では残っている
						// タッチの状態を消す。
						touchDrag.current =
							event.pointerType === 'touch'
								? { startX: event.clientX, engaged: false }
								: null
					}}
					onPointerMove={(event) => {
						const drag = touchDrag.current
						if (
							drag &&
							!drag.engaged &&
							Math.abs(event.clientX - drag.startX) >= 8
						)
							drag.engaged = true
					}}
					onKeyDown={() => {
						// キーボード操作はポインターの状態に関係なく受け付ける。
						touchDrag.current = null
					}}
					onChange={(event) => {
						// タッチのタップでは指の位置へ値が跳ぶ。スクロールを止めようとした
						// タップがスライダーに当たるだけで設定が書き換わるため、タッチでは
						// 横へドラッグし始めてから値を反映する。マウスとキーボードは従来どおり。
						// 状態は次の pointerdown まで残す。Firefox Android のように指を
						// 離したあとで値が通知されるブラウザーでもタップを無視できるように
						// するためで、キーボード操作では keydown で先に消える。
						const drag = touchDrag.current
						if (drag && !drag.engaged) return
						const next = Number(event.currentTarget.value)
						setDraftState({ value: next, draft: String(next), edited: false })
						onChange(field, next)
					}}
				/>
				<span className={styles.value}>
					<input
						aria-label={`${label}の値`}
						type="number"
						min={min}
						max={max}
						step={step}
						value={draft}
						onChange={(event) =>
							setDraftState({
								value,
								draft: event.currentTarget.value,
								edited: true,
							})
						}
						onBlur={commit}
						onKeyDown={(event) => {
							if (event.key === 'Enter') event.currentTarget.blur()
						}}
					/>
					{unit}
				</span>
			</div>
		</div>
	)
}

const marginTabStorageKey = 'shiori.reader.config.margin-tab.v1'
const marginTargetStorageKey = 'shiori.reader.config.margin-target.v1'

type MarginTarget = 'reflow' | 'fixed'

type MarginBaseField =
	| 'marginTop'
	| 'marginRight'
	| 'marginBottom'
	| 'marginLeft'

interface MarginRow {
	label: string
	fields: readonly MarginBaseField[]
}

// 固定レイアウト（漫画）の余白は fixedMargin* に保存する。タブの行は
// リフローのフィールド名で定義し、対象に応じてここで付け替える。
const fixedMarginField: Record<MarginBaseField, keyof ReaderSettings> = {
	marginTop: 'fixedMarginTop',
	marginRight: 'fixedMarginRight',
	marginBottom: 'fixedMarginBottom',
	marginLeft: 'fixedMarginLeft',
}

const marginGroups = {
	all: {
		label: '全体',
		icon: 'margin-all',
		rows: [
			{
				label: '全体',
				fields: ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'],
			},
		],
	},
	axes: {
		label: '上下左右',
		icon: 'margin-axes',
		rows: [
			{ label: '左右', fields: ['marginLeft', 'marginRight'] },
			{ label: '上下', fields: ['marginTop', 'marginBottom'] },
		],
	},
	individual: {
		label: '個別',
		icon: 'margin-individual',
		rows: [
			{ label: '上', fields: ['marginTop'] },
			{ label: '右', fields: ['marginRight'] },
			{ label: '下', fields: ['marginBottom'] },
			{ label: '左', fields: ['marginLeft'] },
		],
	},
} as const satisfies Record<
	string,
	{
		label: string
		icon: 'margin-all' | 'margin-axes' | 'margin-individual'
		rows: readonly MarginRow[]
	}
>

type MarginTab = keyof typeof marginGroups

const MarginSettings = ({
	settings,
	updateSettings,
}: {
	settings: ReaderSettings
	updateSettings: (patch: Partial<ReaderSettings>) => void
}) => {
	const [tab, setTabState] = useState<MarginTab>(() => {
		if (typeof window === 'undefined') return 'all'
		try {
			const stored = globalThis.localStorage?.getItem(marginTabStorageKey)
			return stored !== null && stored in marginGroups
				? (stored as MarginTab)
				: 'all'
		} catch {
			// Storage can be disabled entirely; fall back to the default tab.
			return 'all'
		}
	})
	const setTab = (next: MarginTab) => {
		setTabState(next)
		try {
			globalThis.localStorage?.setItem(marginTabStorageKey, next)
		} catch {
			// Storage can be disabled or full; the tab still switches in memory.
		}
	}
	const [target, setTargetState] = useState<MarginTarget>(() => {
		if (typeof window === 'undefined') return 'reflow'
		try {
			return globalThis.localStorage?.getItem(marginTargetStorageKey) ===
				'fixed'
				? 'fixed'
				: 'reflow'
		} catch {
			return 'reflow'
		}
	})
	const setTarget = (next: MarginTarget) => {
		setTargetState(next)
		try {
			globalThis.localStorage?.setItem(marginTargetStorageKey, next)
		} catch {
			// Storage can be disabled or full; the target still switches in memory.
		}
	}
	const group = marginGroups[tab]
	const resolveFields = (fields: readonly MarginBaseField[]) =>
		fields.map((field) =>
			target === 'fixed' ? fixedMarginField[field] : field,
		)
	return (
		<section className={styles.group} aria-labelledby="margin-heading">
			<h2 id="margin-heading">余白</h2>
			<p className={styles.note}>
				テキストの本では、左右は10px以上で表示されます。
			</p>
			<div className={styles.marginTabs} aria-label="余白を調整する本の種類">
				{(
					[
						['reflow', 'テキストの本'],
						['fixed', '漫画'],
					] as const
				).map(([key, label]) => (
					<button
						key={key}
						type="button"
						aria-pressed={target === key}
						className={styles.marginTab}
						onClick={() => setTarget(key)}
					>
						{label}
					</button>
				))}
			</div>
			<div
				className={styles.marginTabs}
				role="tablist"
				aria-label="余白の範囲"
				// タブリスト自体はタブ移動に含めない。lint の role 判定に合わせるため
				// プログラムからはフォーカスできる形にだけしている。
				tabIndex={-1}
				onKeyDown={(event) => {
					if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
					const keys = Object.keys(marginGroups) as MarginTab[]
					const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')]
					const focused = tabs.indexOf(event.target as Element)
					// 矢印キーは選択中ではなくフォーカスのあるタブから動かす。
					const index = focused >= 0 ? focused : keys.indexOf(tab)
					const next =
						(index + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) %
						keys.length
					setTab(keys[next])
					;(tabs[next] as HTMLElement | undefined)?.focus()
				}}
			>
				{(Object.keys(marginGroups) as MarginTab[]).map((key) => (
					<button
						key={key}
						type="button"
						role="tab"
						aria-selected={tab === key}
						className={styles.marginTab}
						onClick={() => setTab(key)}
						aria-label={marginGroups[key].label}
					>
						<Icon name={marginGroups[key].icon} />
						<span className={styles.srOnly}>{marginGroups[key].label}</span>
					</button>
				))}
			</div>
			{group.rows.map((row) => {
				const fields = resolveFields(row.fields)
				return (
					<NumericSetting
						key={`${target}-${tab}-${row.label}`}
						label={row.label}
						field={fields[0]}
						min={0}
						max={96}
						step={1}
						unit="px"
						value={
							fields.length === 1
								? Number(settings[fields[0]])
								: Math.round(
										fields.reduce(
											(sum, field) => sum + Number(settings[field]),
											0,
										) / fields.length,
									)
						}
						onChange={(_field, next) =>
							updateSettings(
								Object.fromEntries(fields.map((field) => [field, next])),
							)
						}
					/>
				)
			})}
		</section>
	)
}

function Config() {
	const { settings, updateSettings, resetSettings, file } = useReaderApp()
	const navigate = useNavigate()
	const { from, name, origin } = Route.useSearch()
	const setNumber = (field: keyof ReaderSettings, value: number) =>
		updateSettings({ [field]: value })
	return (
		<main className={styles.page}>
			<header className={styles.header}>
				<button
					className={styles.back}
					onClick={() =>
						void navigate(
							from === '/bookshelf/series'
								? { to: '/bookshelf/series', search: { name, from: origin } }
								: { to: from ?? '/' },
						)
					}
					aria-label={file ? '読書に戻る' : '戻る'}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d="m15 18-6-6 6-6M9 12h11" />
					</svg>
				</button>
			</header>
			<CurrentBookEditor file={file} />
			<section className={styles.group} aria-labelledby="display-heading">
				<h2 id="display-heading">表示</h2>
				<label className={styles.selectSetting}>
					<span>見開き</span>
					<select
						value={settings.spread}
						onChange={(event) =>
							updateSettings({
								spread: event.currentTarget.value as ReaderSettings['spread'],
							})
						}
					>
						<option value="auto">自動</option>
						<option value="single">1ページ</option>
						<option value="double">見開き</option>
					</select>
				</label>
				<label className={styles.checkSetting}>
					<input
						type="checkbox"
						checked={settings.firstPageSingle}
						onChange={(event) =>
							updateSettings({ firstPageSingle: event.currentTarget.checked })
						}
					/>
					<span>
						先頭ページを表紙として1枚表示
						<small>表紙がない本ではオフにしてください。</small>
					</span>
				</label>
				<label className={styles.selectSetting}>
					<span>書体</span>
					<select
						value={settings.fontFamily}
						onChange={(event) =>
							updateSettings({
								fontFamily: event.currentTarget
									.value as ReaderSettings['fontFamily'],
							})
						}
					>
						<option value="publisher">書籍指定</option>
						<option value="serif">端末の明朝体</option>
						<option value="sans-serif">端末のゴシック体</option>
					</select>
				</label>
				<NumericSetting
					label="文字サイズ"
					field="fontSize"
					min={12}
					max={36}
					step={1}
					unit="px"
					value={settings.fontSize}
					onChange={setNumber}
				/>
				<NumericSetting
					label="行間"
					field="lineHeight"
					min={1.2}
					max={2.4}
					step={0.1}
					unit=""
					value={settings.lineHeight}
					onChange={setNumber}
				/>
			</section>
			<MarginSettings settings={settings} updateSettings={updateSettings} />
			<section className={styles.group} aria-labelledby="spread-heading">
				<h2 id="spread-heading">見開き</h2>
				<NumericSetting
					label="ページ間隔"
					field="gutter"
					min={0}
					max={64}
					step={1}
					unit="px"
					value={settings.gutter}
					onChange={setNumber}
				/>
			</section>
			<OfflineDiagnostics />
			<button className={styles.reset} onClick={resetSettings}>
				初期設定に戻す
			</button>
			<span className={styles.srOnly}>
				初期値: {DEFAULT_SETTINGS.fontSize}px
			</span>
		</main>
	)
}
