import { useEffect, useState } from 'react'

import { READER_ACTIVITY_EVENT, READER_TURN_EVENT } from '#lib/reader/input'

const IDLE_DELAY = 30_000

interface ReaderChromeOptions {
	active: boolean
	file: File
	pinned: boolean
}

const isToolbarFocus = (target: EventTarget | null) =>
	target instanceof Element &&
	Boolean(
		target.closest(
			'[aria-label="読書画面"] header, [aria-label="読書画面"] footer',
		),
	)

export const useReaderChrome = ({
	active,
	file,
	pinned,
}: ReaderChromeOptions) => {
	const [chromeVisible, setChromeVisible] = useState(true)

	useEffect(() => {
		if (!active) return
		let initialTimer: number | undefined
		let idleTimer: number | undefined
		let focused = isToolbarFocus(document.activeElement)
		const clearTimers = () => {
			if (initialTimer !== undefined) window.clearTimeout(initialTimer)
			if (idleTimer !== undefined) window.clearTimeout(idleTimer)
			initialTimer = undefined
			idleTimer = undefined
		}
		const reveal = () => {
			clearTimers()
			setChromeVisible(true)
			if (!pinned && !focused) {
				idleTimer = window.setTimeout(() => setChromeVisible(false), IDLE_DELAY)
			}
		}
		const focusin = (event: FocusEvent) => {
			focused = isToolbarFocus(event.target)
			if (focused) reveal()
		}
		const focusout = (event: FocusEvent) => {
			if (!isToolbarFocus(event.target)) return
			focused = isToolbarFocus(event.relatedTarget)
			reveal()
		}
		const pointermove = (event: PointerEvent) => {
			if (event.pointerType !== 'touch') reveal()
		}
		const click = (event: MouseEvent) => {
			if (!event.defaultPrevented) reveal()
		}
		document.addEventListener('pointermove', pointermove, { passive: true })
		document.addEventListener('click', click)
		document.addEventListener('keydown', reveal, true)
		document.addEventListener('focusin', focusin)
		document.addEventListener('focusout', focusout)
		document.addEventListener(READER_ACTIVITY_EVENT, reveal)
		const hideForTurn = () => {
			if (pinned || focused) {
				reveal()
				return
			}
			clearTimers()
			setChromeVisible(false)
		}
		document.addEventListener(READER_TURN_EVENT, hideForTurn)
		initialTimer = window.setTimeout(() => {
			initialTimer = undefined
			reveal()
		}, 0)
		return () => {
			clearTimers()
			document.removeEventListener('pointermove', pointermove)
			document.removeEventListener('click', click)
			document.removeEventListener('keydown', reveal, true)
			document.removeEventListener('focusin', focusin)
			document.removeEventListener('focusout', focusout)
			document.removeEventListener(READER_ACTIVITY_EVENT, reveal)
			document.removeEventListener(READER_TURN_EVENT, hideForTurn)
		}
	}, [active, file, pinned])

	return chromeVisible || pinned || !active
}
