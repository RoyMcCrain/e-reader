import type { ReactNode } from 'react'

import { useCarouselTrack } from '#components/library/carousel-scroll'

interface CarouselProps {
	listLabel: string
	prevLabel: string
	nextLabel: string
	children: ReactNode
	className: string
	trackClassName?: string
	hideButtonsWhenUnscrollable?: boolean
	initialScrollLeft?: number
	onScroll?: (scrollLeft: number) => void
}

export const Carousel = ({
	listLabel,
	prevLabel,
	nextLabel,
	children,
	className,
	trackClassName,
	hideButtonsWhenUnscrollable = false,
	initialScrollLeft = 0,
	onScroll,
}: CarouselProps) => {
	const { track, attach, scrollState } = useCarouselTrack(initialScrollLeft)
	const scroll = (direction: number) =>
		track.current?.scrollBy({
			left: direction * track.current.clientWidth * 0.8,
		})
	const showButtons = !hideButtonsWhenUnscrollable || scrollState !== 'none'
	return (
		<div className={className}>
			{showButtons && (
				<button
					aria-label={prevLabel}
					disabled={scrollState === 'start' || scrollState === 'none'}
					onClick={() => scroll(-1)}
				>
					‹
				</button>
			)}
			<ul
				ref={attach}
				className={trackClassName}
				aria-label={listLabel}
				onScroll={(event) => onScroll?.(event.currentTarget.scrollLeft)}
			>
				{children}
			</ul>
			{showButtons && (
				<button
					aria-label={nextLabel}
					disabled={scrollState === 'end' || scrollState === 'none'}
					onClick={() => scroll(1)}
				>
					›
				</button>
			)}
		</div>
	)
}
