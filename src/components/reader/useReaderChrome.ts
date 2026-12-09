import { useCallback, useState } from 'react'

import { READER_ACTIVITY_EVENT, READER_TURN_EVENT } from '#lib/reader/input'

const IDLE_DELAY = 30_000

interface ReaderChromeOptions {
	active: boolean
	pinned: boolean
}

const isToolbarFocus = (target: EventTarget | null) =>
	target instanceof Element &&
	Boolean(
		target.closest(
			'[aria-label="読書画面"] header, [aria-label="読書画面"] footer',
		),
	)

export const useReaderChrome = ({ active, pinned }: ReaderChromeOptions) => {
	const [chromeVisible, setChromeVisible] = useState(true)

	// The root ref owns the document listeners and timers while active. Pinned
	// and active changes re-bind so cleanup runs first.
	const bindRoot = useCallback(
		(root: HTMLElement | null) => {
			if (!root || !active) return
			const doc = root.ownerDocument
			let initialTimer: number | undefined
			let idleTimer: number | undefined
			let focused = isToolbarFocus(doc.activeElement)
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
					idleTimer = window.setTimeout(
						() => setChromeVisible(false),
						IDLE_DELAY,
					)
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
			const hideForTurn = () => {
				if (pinned || focused) {
					reveal()
					return
				}
				clearTimers()
				setChromeVisible(false)
			}
			doc.addEventListener('pointermove', pointermove, { passive: true })
			doc.addEventListener('click', click)
			doc.addEventListener('keydown', reveal, true)
			doc.addEventListener('focusin', focusin)
			doc.addEventListener('focusout', focusout)
			doc.addEventListener(READER_ACTIVITY_EVENT, reveal)
			doc.addEventListener(READER_TURN_EVENT, hideForTurn)
			initialTimer = window.setTimeout(() => {
				initialTimer = undefined
				reveal()
			}, 0)
			return () => {
				clearTimers()
				doc.removeEventListener('pointermove', pointermove)
				doc.removeEventListener('click', click)
				doc.removeEventListener('keydown', reveal, true)
				doc.removeEventListener('focusin', focusin)
				doc.removeEventListener('focusout', focusout)
				doc.removeEventListener(READER_ACTIVITY_EVENT, reveal)
				doc.removeEventListener(READER_TURN_EVENT, hideForTurn)
			}
		},
		[active, pinned],
	)

	return { chromeVisible: chromeVisible || pinned || !active, bindRoot }
}
