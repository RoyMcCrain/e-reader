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
	onScroll?: () => void
}

export const Carousel = ({
	listLabel,
	prevLabel,
	nextLabel,
	children,
	className,
	trackClassName,
	hideButtonsWhenUnscrollable = false,
	onScroll,
}: CarouselProps) => {
	const { track, attach, scrollState } = useCarouselTrack()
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
				onScroll={onScroll}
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
