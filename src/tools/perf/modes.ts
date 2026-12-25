export const modes = [
	'all',
	'lighthouse',
	'sitespeed',
	'devtools',
	'large',
] as const

export type Mode = (typeof modes)[number]

// Tracing distorts DOM-heavy timings, so it runs only when explicitly requested.
export const traceEnabled = (value: string | undefined) => value === '1'

export const parseMode = (value: string | undefined): Mode => {
	if ((modes as readonly string[]).includes(value ?? '')) return value as Mode
	throw new Error(
		`Unknown mode: ${value ?? '(none)'}. Use one of: ${modes.join(', ')}`,
	)
}
