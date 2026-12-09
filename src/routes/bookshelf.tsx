import { createFileRoute, useLocation } from '@tanstack/react-router'
import { useRef } from 'react'

import { Library } from '#components/library/Library'
import { parseSeriesName } from '#lib/library/metadata'
import { rememberedSeriesName } from '#lib/library/series-origin'

export const Route = createFileRoute('/bookshelf')({
	validateSearch: (
		search: Record<string, unknown>,
	): { from?: 'series'; name?: string } => ({
		from: search.from === 'series' ? 'series' : undefined,
		name: parseSeriesName(search.name),
	}),
	component: BookshelfPage,
})

function BookshelfPage() {
	const cancelPending = useRef<(() => void) | null>(null)
	const { from, name } = Route.useSearch()
	const historyKey = useLocation({
		select: (location) => location.state.__TSR_key,
	})
	const remembered = rememberedSeriesName(historyKey)
	const seriesTarget =
		remembered ?? (from === 'series' ? (name ?? '') : undefined)
	return (
		<Library
			cancelPending={cancelPending}
			presentation="bookshelf"
			seriesTarget={seriesTarget}
		/>
	)
}
