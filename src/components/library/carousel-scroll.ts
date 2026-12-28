import { useCallback, useRef, useState } from 'react'

export type ScrollState = 'none' | 'start' | 'middle' | 'end'

type ScrollMetrics = Pick<
	HTMLElement,
	'clientWidth' | 'scrollLeft' | 'scrollWidth'
>

export const scrollStateOf = (element: ScrollMetrics) => {
	const maxScroll = element.scrollWidth - element.clientWidth
	if (maxScroll <= 1) return 'none'
	if (element.scrollLeft <= 1) return 'start'
	if (element.scrollLeft >= maxScroll - 1) return 'end'
	return 'middle'
}

// Tracks scroll, resize, and item changes of a track; returns the cleanup that stops tracking.
// The first state comes from ResizeObserver's initial callback instead of a synchronous read,
// because reading layout while React commits forces a style recalc of the whole page per track.
const watchTrack = (
	element: HTMLElement,
	onState: (state: ScrollState) => void,
) => {
	let current: ScrollState = 'none'
	const update = () => {
		const next = scrollStateOf(element)
		if (next === current) return
		current = next
		onState(next)
	}
	let frame = 0
	const schedule = () => {
		if (frame !== 0) return
		frame = requestAnimationFrame(() => {
			frame = 0
			update()
		})
	}
	element.addEventListener('scroll', schedule, { passive: true })
	const resizes = new ResizeObserver(schedule)
	resizes.observe(element)
	const items = new MutationObserver(schedule)
	items.observe(element, { childList: true })
	return () => {
		element.removeEventListener('scroll', schedule)
		resizes.disconnect()
		items.disconnect()
		cancelAnimationFrame(frame)
	}
}

// Memoized with no dependencies: the callback re-attaches only when React mounts or unmounts the track.
const coarsePointer = () =>
	globalThis.matchMedia?.('(pointer: coarse)').matches ?? false

export const useCarouselTrack = () => {
	const [scrollState, setScrollState] = useState<ScrollState>('none')
	const track = useRef<HTMLUListElement | null>(null)
	const attach = useCallback((element: HTMLUListElement | null) => {
		track.current = element
		if (!element || coarsePointer()) return undefined
		const stop = watchTrack(element, setScrollState)
		return () => {
			stop()
			track.current = null
		}
	}, [])
	return { track, attach, scrollState }
}
