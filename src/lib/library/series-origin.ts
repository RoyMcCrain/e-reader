import type { ParsedLocation } from '@tanstack/react-router'

import { parseSeriesName } from './metadata'

// Series last opened from each shelf history entry, keyed by router __TSR_key.
// Bounded so old entries cannot grow the map without limit.
const maxRememberedEntries = 40
const seriesOpenedFrom = new Map<string, string>()

export const rememberSeriesOpened = (key: string, name: string) => {
	seriesOpenedFrom.delete(key)
	seriesOpenedFrom.set(key, name)
	const oldest = seriesOpenedFrom.keys().next().value
	if (seriesOpenedFrom.size > maxRememberedEntries && oldest !== undefined)
		seriesOpenedFrom.delete(oldest)
}

export const rememberedSeriesName = (key: string | undefined) =>
	key === undefined ? undefined : seriesOpenedFrom.get(key)

// Records the series opened from the shelf, keyed by the shelf entry being left.
export const rememberSeriesFromShelf = ({
	fromLocation,
	toLocation,
}: {
	fromLocation?: ParsedLocation
	toLocation: ParsedLocation
}) => {
	const search: Record<string, unknown> = toLocation.search
	if (
		fromLocation?.pathname !== '/bookshelf' ||
		toLocation.pathname !== '/bookshelf/series' ||
		search.from !== '/bookshelf'
	)
		return
	const key = fromLocation.state.__TSR_key
	if (key !== undefined)
		rememberSeriesOpened(key, parseSeriesName(search.name) ?? '')
}
