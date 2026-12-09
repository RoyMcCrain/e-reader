import { createRouter } from '@tanstack/react-router'

import { rememberSeriesFromShelf } from '#lib/library/series-origin'
import { routeTree } from '#routeTree.gen'

export const getRouter = () => {
	const router = createRouter({ routeTree })
	// Browser-only and once per router: the listener lives as long as the page.
	if (typeof window !== 'undefined')
		router.subscribe('onBeforeLoad', rememberSeriesFromShelf)
	return router
}
