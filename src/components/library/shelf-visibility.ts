import { useCallback, useRef, useState } from 'react'

// The first sections render without waiting for the observer, so the first screen is never empty.
export const EAGER_SHELF_COUNT = 3

// Render a little ahead downward, but do not spend frames on shelves a fast fling only passes through.
const ROOT_MARGIN = '0px 0px 25% 0px'
const REVEAL_BATCH_MS = 50
const SCROLL_SETTLE_MS = 120
const FAST_SCROLL_PX_PER_MS = 4

export const shouldRenderShelfBody = ({
	lazy,
	index,
	revealed,
	eagerCount = EAGER_SHELF_COUNT,
}: {
	lazy: boolean
	index: number
	revealed: boolean
	eagerCount?: number
}) => !lazy || index < eagerCount || revealed

export type ShelfObserveRef = (
	element: HTMLElement | null,
) => (() => void) | undefined

// One observer per list, rooted at the enclosing `main` scroller and created by the first section.
// Each shelf owns its render state, so visibility changes never reconcile every other shelf.
// During a fast fling, rendering waits until the scroll slows or settles; offscreen shelves still unmount.
export const useShelfReveal = () => {
	const observer = useRef<IntersectionObserver | null>(null)
	const callbacks = useRef(
		new Map<Element, { key: string; setVisible: (visible: boolean) => void }>(),
	)
	// Horizontally expanded carousels keep their scroll position, so they are never virtualized away.
	const expanded = useRef(new Set<string>())
	const carouselPositions = useRef(new Map<string, number>())
	const [, setExpandedVersion] = useState(0)
	const intersecting = useRef(new Map<Element, boolean>())
	const pending = useRef(new Set<Element>())
	const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	)
	const stopObserver = useRef<() => void>(() => {})
	const ensureObserver = useCallback((element: Element) => {
		if (observer.current) return observer.current
		const root = element.closest<HTMLElement>('main')
		let velocity = 0
		let fast = false
		let lastTime: number | undefined
		let lastTop = root?.scrollTop ?? 0
		let settleTimer: ReturnType<typeof setTimeout> | undefined
		const flushPending = () => {
			flushTimer.current = undefined
			for (const element of [...pending.current]) {
				pending.current.delete(element)
				callbacks.current.get(element)?.setVisible(true)
			}
		}
		const scheduleFlush = () => {
			if (flushTimer.current !== undefined) return
			flushTimer.current = setTimeout(flushPending, REVEAL_BATCH_MS)
		}
		const stopFlush = () => {
			if (flushTimer.current === undefined) return
			clearTimeout(flushTimer.current)
			flushTimer.current = undefined
		}
		const flushVisible = () => {
			for (const [element, visible] of intersecting.current) {
				if (visible) callbacks.current.get(element)?.setVisible(true)
			}
			pending.current.clear()
		}
		const settleScroll = () => {
			settleTimer = undefined
			velocity = 0
			fast = false
			lastTime = undefined
			flushVisible()
		}
		const onScroll = () => {
			if (!root) return
			const now = performance.now()
			// After an idle pause there is no previous frame to compare with; use one frame
			// rather than the whole idle period, which would hide the start of a fast fling.
			const elapsed = lastTime === undefined ? 1000 / 60 : now - lastTime
			const top = root.scrollTop
			if (elapsed > 0) {
				const instantaneous = Math.abs(top - lastTop) / elapsed
				velocity =
					velocity === 0 ? instantaneous : velocity * 0.6 + instantaneous * 0.4
			}
			lastTime = now
			lastTop = top
			const nextFast = velocity > FAST_SCROLL_PX_PER_MS
			if (!fast && nextFast) {
				// Entries found just before the fling was detected must not render midway through it.
				pending.current.clear()
				stopFlush()
			}
			if (fast && !nextFast) flushVisible()
			fast = nextFast
			if (settleTimer !== undefined) clearTimeout(settleTimer)
			settleTimer = setTimeout(settleScroll, SCROLL_SETTLE_MS)
		}
		const shared = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const observed = callbacks.current.get(entry.target)
					if (!observed) continue
					intersecting.current.set(entry.target, entry.isIntersecting)
					if (entry.isIntersecting) {
						if (!fast) {
							pending.current.add(entry.target)
							scheduleFlush()
						}
						continue
					}
					pending.current.delete(entry.target)
					if (
						!expanded.current.has(observed.key) &&
						!entry.target.contains(document.activeElement)
					)
						observed.setVisible(false)
				}
			},
			{ root, rootMargin: ROOT_MARGIN },
		)
		const stop = () => {
			if (settleTimer !== undefined) clearTimeout(settleTimer)
			stopFlush()
			pending.current.clear()
			intersecting.current.clear()
			root?.removeEventListener('scroll', onScroll)
			shared.disconnect()
			observer.current = null
		}
		root?.addEventListener('scroll', onScroll, { passive: true })
		stopObserver.current = stop
		observer.current = shared
		return shared
	}, [])
	const observeShelf = useCallback(
		(key: string, setVisible: (visible: boolean) => void): ShelfObserveRef =>
			(element) => {
				if (!element || typeof IntersectionObserver === 'undefined')
					return undefined
				const shared = ensureObserver(element)
				callbacks.current.set(element, { key, setVisible })
				shared.observe(element)
				return () => {
					pending.current.delete(element)
					intersecting.current.delete(element)
					shared.unobserve(element)
					callbacks.current.delete(element)
					if (callbacks.current.size === 0) stopObserver.current()
				}
			},
		[ensureObserver],
	)
	const markShelfExpanded = useCallback((key: string, scrollLeft?: number) => {
		const wasExpanded = expanded.current.has(key)
		expanded.current.add(key)
		if (scrollLeft !== undefined) carouselPositions.current.set(key, scrollLeft)
		if (!wasExpanded) setExpandedVersion((version) => version + 1)
	}, [])
	// expanded itself is a ref; the version update above re-renders consumers after the first expansion.
	const isShelfExpanded = useCallback(
		(key: string) => expanded.current.has(key),
		[],
	)
	const carouselScrollLeft = useCallback(
		(key: string) => carouselPositions.current.get(key) ?? 0,
		[],
	)
	return {
		lazy: typeof window === 'undefined' || 'IntersectionObserver' in window,
		observeShelf,
		markShelfExpanded,
		isShelfExpanded,
		carouselScrollLeft,
	}
}
