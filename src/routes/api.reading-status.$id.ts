import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'

import { handleReadingStatus } from '#server/reading-status'

export const Route = createFileRoute('/api/reading-status/$id')({
	server: {
		handlers: {
			ANY: ({ request, params }) =>
				handleReadingStatus(request, env, params.id),
		},
	},
})
