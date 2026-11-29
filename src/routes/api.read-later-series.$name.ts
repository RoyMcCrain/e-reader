import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'

import { handleReadLaterSeriesItem } from '#server/read-later'

export const Route = createFileRoute('/api/read-later-series/$name')({
	server: {
		handlers: {
			ANY: ({ request, params }) =>
				handleReadLaterSeriesItem(request, env, params.name),
		},
	},
})
