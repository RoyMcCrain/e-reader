import { useState } from 'react'

import {
	formatOfflineReport,
	gatherOfflineReport,
} from '#lib/pwa/offline-diagnostics'

import configStyles from '#routes/config.module.css'
import styles from './OfflineDiagnostics.module.css'

export function OfflineDiagnostics() {
	const [running, setRunning] = useState(false)
	const [report, setReport] = useState('')
	const check = async () => {
		setRunning(true)
		try {
			setReport(formatOfflineReport(await gatherOfflineReport()))
		} finally {
			setRunning(false)
		}
	}
	return (
		<section className={configStyles.group} aria-labelledby="offline-heading">
			<h2 id="offline-heading">オフライン保存の状態</h2>
			<p className={styles.description}>
				アプリ本体の保存をやり直して、端末の保存状態を表示します。
			</p>
			<button
				className={`${configStyles.reset} ${styles.button}`}
				disabled={running}
				onClick={() => void check()}
			>
				{running ? '確認しています…' : '状態を確認'}
			</button>
			{report && (
				<output data-testid="offline-report">
					<pre className={styles.report}>{report}</pre>
				</output>
			)}
		</section>
	)
}
