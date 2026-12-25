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
	const update = () => onState(scrollStateOf(element))
	element.addEventListener('scroll', update)
	let frame = 0
	const schedule = () => {
		cancelAnimationFrame(frame)
		frame = requestAnimationFrame(update)
	}
	const resizes = new ResizeObserver(schedule)
	resizes.observe(element)
	const items = new MutationObserver(schedule)
	items.observe(element, { childList: true })
	return () => {
		element.removeEventListener('scroll', update)
		resizes.disconnect()
		items.disconnect()
		cancelAnimationFrame(frame)
	}
}

// Memoized with no dependencies: the callback re-attaches only when React mounts or unmounts the track.
export const useCarouselTrack = () => {
	const [scrollState, setScrollState] = useState<ScrollState>('none')
	const track = useRef<HTMLUListElement | null>(null)
	const attach = useCallback((element: HTMLUListElement | null) => {
		track.current = element
		if (!element) return undefined
		const stop = watchTrack(element, setScrollState)
		return () => {
			stop()
			track.current = null
		}
	}, [])
	return { track, attach, scrollState }
}
