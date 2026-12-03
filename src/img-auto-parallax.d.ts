import type { DetailedHTMLProps, HTMLAttributes } from 'react'

declare module 'react' {
	namespace JSX {
		interface IntrinsicElements {
			'img-auto-parallax': DetailedHTMLProps<
				HTMLAttributes<HTMLElement>,
				HTMLElement
			> & {
				src?: string
				alt?: string
				loading?: 'lazy' | 'eager'
				decoding?: 'async' | 'sync' | 'auto'
				disabled?: boolean
			}
		}
	}
}
