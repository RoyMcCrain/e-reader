import styles from './DownloadStatus.module.css'

export const DownloadStatus = ({ className }: { className?: string }) => {
	const classes = className ? `${styles.status} ${className}` : styles.status
	return (
		<output className={classes} aria-label="本をダウンロードしています…">
			<span className={styles.spinner} aria-hidden="true" />
		</output>
	)
}
