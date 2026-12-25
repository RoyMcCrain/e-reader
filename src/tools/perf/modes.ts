export const modes = [
	'all',
	'lighthouse',
	'sitespeed',
	'devtools',
	'large',
] as const

export type Mode = (typeof modes)[number]

export const parseMode = (value: string | undefined): Mode => {
	if ((modes as readonly string[]).includes(value ?? '')) return value as Mode
	throw new Error(
		`Unknown mode: ${value ?? '(none)'}. Use one of: ${modes.join(', ')}`,
	)
}
