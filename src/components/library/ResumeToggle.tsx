import { useReaderApp } from '#components/providers/ReaderProvider'
import { Icon } from '#components/reader/Icon'

import styles from '#components/library/LastSessionResume.module.css'

export const resumePanelId = 'last-session-resume'

export const ResumeToggle = () => {
	const { lastSession, resumeCollapsed, toggleResume } = useReaderApp()
	if (!lastSession) return null
	return (
		<button
			type="button"
			className={styles.resumeToggle}
			aria-label={resumeCollapsed ? '前回の続きを表示' : '前回の続きを隠す'}
			aria-expanded={!resumeCollapsed}
			aria-controls={resumePanelId}
			onClick={toggleResume}
		>
			<Icon name={resumeCollapsed ? 'panel-top-open' : 'panel-top-close'} />
		</button>
	)
}
