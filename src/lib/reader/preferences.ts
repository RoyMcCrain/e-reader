import { readLocalJson, writeLocalJson } from '#lib/local-json.ts'

export interface ReaderSettings {
	fontFamily: 'publisher' | 'serif' | 'sans-serif'
	fontSize: number
	lineHeight: number
	marginTop: number
	marginRight: number
	marginBottom: number
	marginLeft: number
	fixedMarginTop: number
	fixedMarginRight: number
	fixedMarginBottom: number
	fixedMarginLeft: number
	spread: 'auto' | 'single' | 'double'
	gutter: number
	firstPageSingle: boolean
}

export const DEFAULT_SETTINGS = {
	fontFamily: 'publisher',
	fontSize: 16,
	lineHeight: 1.8,
	marginTop: 8,
	marginRight: 8,
	marginBottom: 8,
	marginLeft: 8,
	fixedMarginTop: 8,
	fixedMarginRight: 8,
	fixedMarginBottom: 8,
	fixedMarginLeft: 8,
	spread: 'auto',
	gutter: 16,
	firstPageSingle: true,
} satisfies ReaderSettings

export const SETTINGS_KEY = 'shiori.reader.settings.v1'

const bounded = (value: unknown, fallback: number, min: number, max: number) =>
	typeof value === 'number' && Number.isFinite(value)
		? Math.min(max, Math.max(min, value))
		: fallback

export const normalizeSettings = (value: unknown): ReaderSettings => {
	const input = value && typeof value === 'object' ? value : {}
	const settings = input as Partial<Record<keyof ReaderSettings, unknown>>
	const normalized: ReaderSettings = {
		fontFamily:
			settings.fontFamily === 'serif' || settings.fontFamily === 'sans-serif'
				? settings.fontFamily
				: 'publisher',
		fontSize: bounded(settings.fontSize, DEFAULT_SETTINGS.fontSize, 12, 36),
		lineHeight: bounded(
			settings.lineHeight,
			DEFAULT_SETTINGS.lineHeight,
			1.2,
			2.4,
		),
		marginTop: bounded(settings.marginTop, DEFAULT_SETTINGS.marginTop, 0, 96),
		marginRight: bounded(
			settings.marginRight,
			DEFAULT_SETTINGS.marginRight,
			0,
			96,
		),
		marginBottom: bounded(
			settings.marginBottom,
			DEFAULT_SETTINGS.marginBottom,
			0,
			96,
		),
		marginLeft: bounded(
			settings.marginLeft,
			DEFAULT_SETTINGS.marginLeft,
			0,
			96,
		),
		fixedMarginTop: 0,
		fixedMarginRight: 0,
		fixedMarginBottom: 0,
		fixedMarginLeft: 0,
		spread:
			settings.spread === 'single' || settings.spread === 'double'
				? settings.spread
				: 'auto',
		gutter: bounded(settings.gutter, DEFAULT_SETTINGS.gutter, 0, 64),
		firstPageSingle:
			typeof settings.firstPageSingle === 'boolean'
				? settings.firstPageSingle
				: true,
	}
	// Fixed-layout margins were added later: a stored setting without them
	// inherits the shared margin values the book already rendered with.
	normalized.fixedMarginTop = bounded(
		settings.fixedMarginTop,
		normalized.marginTop,
		0,
		96,
	)
	normalized.fixedMarginRight = bounded(
		settings.fixedMarginRight,
		normalized.marginRight,
		0,
		96,
	)
	normalized.fixedMarginBottom = bounded(
		settings.fixedMarginBottom,
		normalized.marginBottom,
		0,
		96,
	)
	normalized.fixedMarginLeft = bounded(
		settings.fixedMarginLeft,
		normalized.marginLeft,
		0,
		96,
	)
	return normalized
}

export const readSettings = () => {
	const stored = readLocalJson(SETTINGS_KEY)
	return stored === undefined ? DEFAULT_SETTINGS : normalizeSettings(stored)
}

export const writeSettings = (value: unknown) => {
	writeLocalJson(SETTINGS_KEY, normalizeSettings(value))
}

// Reflowable text needs more side room than a fixed-layout manga page, so the
// horizontal margin never goes below this floor for reflowable books.
export const REFLOW_MIN_HORIZONTAL_MARGIN = 10

export const horizontalMarginFor = (configured: number, fixedLayout: boolean) =>
	fixedLayout ? configured : Math.max(configured, REFLOW_MIN_HORIZONTAL_MARGIN)

// Margins are stored separately for reflowable text and fixed-layout books
// (manga). The host padding and the spread decision both use the set matching
// the book being rendered.
export const marginsFor = (settings: ReaderSettings, fixedLayout: boolean) =>
	fixedLayout
		? {
				top: settings.fixedMarginTop,
				right: settings.fixedMarginRight,
				bottom: settings.fixedMarginBottom,
				left: settings.fixedMarginLeft,
			}
		: {
				top: settings.marginTop,
				right: settings.marginRight,
				bottom: settings.marginBottom,
				left: settings.marginLeft,
			}
