import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'

import { handleReadLater } from '#server/read-later'

export const Route = createFileRoute('/api/read-later')({
	server: {
		handlers: {
			ANY: ({ request }) => handleReadLater(request, env),
		},
	},
})
