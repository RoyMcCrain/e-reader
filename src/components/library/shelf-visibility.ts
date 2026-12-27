import { useCallback, useRef, useState } from 'react'

// The first sections render without waiting for the observer, so the first screen is never empty.
// Keep SSR and hydration small on low-end Android; the observer fills shelves one screen ahead.
export const EAGER_SHELF_COUNT = 3

// Loads shelves about one screen ahead of the scroller so their cards are ready before they
// scroll in. Percentages resolve against the root's height for the top and bottom margins.
const ROOT_MARGIN = '100% 0px'

export const shouldRenderShelfBody = ({
	lazy,
	index,
	key,
	revealed,
}: {
	lazy: boolean
	index: number
	key: string
	revealed: ReadonlySet<string>
}) => !lazy || index < EAGER_SHELF_COUNT || revealed.has(key)

// Returns the same set when nothing is new, so React state does not update.
export const addRevealed = (
	revealed: ReadonlySet<string>,
	keys: readonly string[],
) => {
	const fresh = keys.filter((key) => !revealed.has(key))
	if (fresh.length === 0) return revealed
	return new Set([...revealed, ...fresh])
}

export type ShelfObserveRef = (
	element: HTMLElement | null,
) => (() => void) | undefined

// One observer per list, rooted at the enclosing `main` scroller and created by the first section.
// `lazy` is true wherever IntersectionObserver exists (and on the server), so server HTML,
// hydration and later renders show the same eager shelves and never drop built carousels.
// `observeShelf(key)` returns a callback ref that reveals that shelf once it nears the scroller.
export const useShelfReveal = () => {
	const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set())
	const observer = useRef<IntersectionObserver | null>(null)
	const keys = useRef(new Map<Element, string>())
	const ensureObserver = useCallback((element: Element) => {
		if (observer.current) return observer.current
		const root = element.closest<HTMLElement>('main')
		const shared = new IntersectionObserver(
			(entries) => {
				const visible: string[] = []
				for (const entry of entries) {
					if (!entry.isIntersecting) continue
					const key = keys.current.get(entry.target)
					shared.unobserve(entry.target)
					keys.current.delete(entry.target)
					if (key !== undefined) visible.push(key)
				}
				if (visible.length > 0)
					setRevealed((prev) => addRevealed(prev, visible))
				if (keys.current.size === 0) {
					shared.disconnect()
					observer.current = null
				}
			},
			{ root, rootMargin: ROOT_MARGIN },
		)
		observer.current = shared
		return shared
	}, [])
	const observeShelf = useCallback(
		(key: string): ShelfObserveRef =>
			(element) => {
				if (!element || typeof IntersectionObserver === 'undefined')
					return undefined
				const shared = ensureObserver(element)
				keys.current.set(element, key)
				shared.observe(element)
				return () => {
					shared.unobserve(element)
					keys.current.delete(element)
					if (keys.current.size === 0) {
						shared.disconnect()
						observer.current = null
					}
				}
			},
		[ensureObserver],
	)
	return {
		lazy: typeof window === 'undefined' || 'IntersectionObserver' in window,
		revealed,
		observeShelf,
	}
}
