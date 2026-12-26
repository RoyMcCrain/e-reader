import { createFileRoute } from '@tanstack/react-router'
import { env } from 'cloudflare:workers'

import { handleMcp } from '#server/mcp.ts'

export const Route = createFileRoute('/mcp')({
	server: { handlers: { ANY: ({ request }) => handleMcp(request, env) } },
})
