// Opt-in User Timing measures. Enabled only when the initial page URL has ?perf=1.
const MAX_ENTRIES = 200
const noop = () => {}
type TimingName =
	| 'catalog.fetch'
	| 'book.download'
	| 'book.hash'
	| 'reader.open'
	| 'reader.turn.epub'
	| 'reader.turn.zip'
const counts = new Map<TimingName, number>()

const readFlag = () => {
	try {
		return (
			typeof window !== 'undefined' &&
			new URLSearchParams(window.location.search).get('perf') === '1'
		)
	} catch {
		return false
	}
}

// Read once at module load, so SPA route changes keep the flag and a reload without it turns it off.
const enabled = readFlag()

const record = (name: TimingName, start: number) => {
	try {
		const measure = `shiori.${name}`
		const count = counts.get(name) ?? 0
		if (count === MAX_ENTRIES) performance.clearMeasures(measure)
		performance.measure(measure, { start })
		counts.set(name, (count % MAX_ENTRIES) + 1)
	} catch {
		// Fail open: timing never changes app behaviour.
	}
}

// Call the returned function only on successful completion.
export const startTiming = (name: TimingName) => {
	if (!enabled) return noop
	try {
		const start = performance.now()
		return () => record(name, start)
	} catch {
		return noop
	}
}
