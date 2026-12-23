import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'

import { handleReadingStatuses } from '#server/reading-status'

export const Route = createFileRoute('/api/reading-status')({
	server: {
		handlers: {
			ANY: ({ request }) => handleReadingStatuses(request, env),
		},
	},
})
