import type { KeyboardEvent, MouseEvent } from 'react'

import { Icon } from '#components/reader/Icon'
import {
	progressLocation,
	progressRemaining,
	progressValue,
} from '#lib/reader/progress'

import styles from '#components/reader/Reader.module.css'

interface ReaderProgressProps {
	count: number
	currentIndex: number
	indices: number[]
	progress: number
	atStart: boolean
	atEnd: boolean
	loading: boolean
	unavailable: boolean
	direction: 'ltr' | 'rtl'
	onSeek: (fraction: number) => void
	onStep: (next: boolean) => void
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))

const fractionAt = (event: MouseEvent<HTMLDivElement>, rtl: boolean) => {
	const rect = event.currentTarget.getBoundingClientRect()
	if (rect.width <= 0) return
	const fraction = clamp((event.clientX - rect.left) / rect.width)
	return rtl ? 1 - fraction : fraction
}

export const ReaderProgress = ({
	count,
	currentIndex,
	indices,
	progress,
	atStart,
	atEnd,
	loading,
	unavailable,
	direction,
	onSeek,
	onStep,
}: ReaderProgressProps) => {
	if (loading || unavailable)
		return (
			<div className={styles.progress}>
				<div className={styles.progressTrack} aria-hidden="true" />
			</div>
		)

	const rtl = direction === 'rtl'
	const value = progressValue(progress, atEnd)
	const location = progressLocation(count, currentIndex, indices)
	const remaining = progressRemaining(count, currentIndex, indices)
	const detail = atEnd ? '最終ページ' : remaining
	const valueText = [location, `${value}%`, detail].filter(Boolean).join('、')

	const handleClick = (event: MouseEvent<HTMLDivElement>) => {
		const fraction = fractionAt(event, rtl)
		if (fraction !== undefined) onSeek(fraction)
	}
	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const forward = event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')
		const backward = event.key === (rtl ? 'ArrowRight' : 'ArrowLeft')
		if (event.key === 'Home') onSeek(0)
		else if (event.key === 'End') onSeek(1)
		else if (forward || event.key === 'ArrowUp') onStep(true)
		else if (backward || event.key === 'ArrowDown') onStep(false)
		else return
		event.preventDefault()
		event.stopPropagation()
	}

	return (
		<div className={styles.progress} title={valueText}>
			<button
				className={styles.progressStart}
				aria-label="最初に戻る"
				title="最初に戻る"
				disabled={atStart}
				onClick={() => onSeek(0)}
			>
				<Icon name="skip-back" />
			</button>
			{count > 0 && (
				<span className={styles.progressLabel} dir="ltr">
					{location}
				</span>
			)}
			{/* oxlint-disable jsx-a11y/prefer-tag-over-role -- keep the styled RTL-aware indicator as a div while exposing its complete accessible slider semantics. */}
			<div
				className={`${styles.progressTrack} ${styles.progressSeekable}`}
				role="slider"
				tabIndex={0}
				aria-label="読書の進捗"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={value}
				aria-valuetext={valueText}
				dir={direction}
				onClick={handleClick}
				onKeyDown={handleKeyDown}
			>
				<span className={styles.progressFill} style={{ width: `${value}%` }} />
			</div>
			{/* oxlint-enable jsx-a11y/prefer-tag-over-role */}
		</div>
	)
}
