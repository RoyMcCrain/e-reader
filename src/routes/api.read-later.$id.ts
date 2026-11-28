import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'

import { handleReadLaterItem } from '#server/read-later'

export const Route = createFileRoute('/api/read-later/$id')({
	server: {
		handlers: {
			ANY: ({ request, params }) =>
				handleReadLaterItem(request, env, params.id),
		},
	},
})
