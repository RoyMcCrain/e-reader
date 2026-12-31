// The reader page is always light, but iframes follow the OS color scheme.
export const fixLightScheme = (css: string) =>
	css
		// Without a declaration, light-dark() picks its light side.
		.replace(/(?<![\w.#-])color-scheme\s*:/gi, '--color-scheme:')
		.replace(
			/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi,
			(_, scheme: string) =>
				scheme.toLowerCase() === 'dark' ? '(width < 0px)' : '(width >= 0px)',
		)
