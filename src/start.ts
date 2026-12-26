import {
	createCsrfMiddleware,
	createMiddleware,
	createStart,
} from '@tanstack/react-start'

import { hostAllowsPath } from '#server/mcp-host.ts'

// createStart replaces TanStack Start's default CSRF middleware, so it is added back here.
const csrf = createCsrfMiddleware({
	filter: (context) => context.handlerType === 'serverFn',
})

const hostIsolation = createMiddleware().server(async ({ next, request }) => {
	if (!hostAllowsPath(new URL(request.url)))
		return new Response('Not found', { status: 404 })
	return next()
})

export const startInstance = createStart(() => ({
	requestMiddleware: [csrf, hostIsolation],
}))
