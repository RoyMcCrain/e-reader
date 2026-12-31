import { expect, test } from 'vite-plus/test'

import { fixLightScheme } from '#lib/reader/color-scheme'

test.each([
	['(prefers-color-scheme: dark)', '(width < 0px)'],
	['(prefers-color-scheme: light)', '(width >= 0px)'],
	[
		'screen and ( PREFERS-COLOR-SCHEME :dark ) and (min-width: 1px)',
		'screen and (width < 0px) and (min-width: 1px)',
	],
	[
		'@media (prefers-color-scheme: DARK) {} @media (prefers-color-scheme: dark) {}',
		'@media (width < 0px) {} @media (width < 0px) {}',
	],
	[
		':root { color-scheme: light dark !important } p { COLOR-SCHEME : dark }',
		':root { --color-scheme: light dark !important } p { --color-scheme: dark }',
	],
	[
		'.color-scheme:hover, #color-scheme:hover {}',
		'.color-scheme:hover, #color-scheme:hover {}',
	],
	['(prefers-reduced-motion: reduce)', '(prefers-reduced-motion: reduce)'],
])('fixes %s to the light page', (query, expected) => {
	expect(fixLightScheme(query)).toBe(expected)
})
