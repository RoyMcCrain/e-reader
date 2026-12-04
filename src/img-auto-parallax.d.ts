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
				strength?: number
				multiplier?: string
				idle?: 'none' | 'sway'
				'trigger-hover-target'?: string
				'focus-blur'?: number
				'focus-blur-on'?: 'always' | 'hover'
			}
		}
	}
}
