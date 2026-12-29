import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'

import { verifiedSubject } from '#server/access.ts'
import { reply } from '#server/http.ts'
import type { LibraryEnv } from '#server/library.ts'
import type { McpContext } from '#server/mcp-library.ts'
import { registerReaderTools } from '#server/mcp-tools.ts'

const accessHeader = 'Cf-Access-Jwt-Assertion'

// The MCP audience replaces the reader audience. Service tokens are refused, and the
// reader audience is never used as a fallback.
const mcpEnvFor = (env: LibraryEnv): LibraryEnv => ({
	...env,
	ACCESS_AUD: env.ACCESS_MCP_AUD,
	ACCESS_ALLOWED_SERVICE_TOKEN: undefined,
	accessMode: 'mcp',
})

const deniedResponse = (reason: string, lifetime?: number) => {
	console.warn({
		event: 'mcp_access_denied',
		reason,
		...(reason === 'lifetime_exceeded' ? { lifetime } : {}),
	})
	return reply({ error: 'unauthorized' }, 401)
}

const createServer = (context: McpContext) => {
	const server = new McpServer({ name: 'e-reader', version: '1.0.0' })
	registerReaderTools(server, context)
	return server
}

export const handleMcp = async (request: Request, env: LibraryEnv) => {
	if (!env.ACCESS_MCP_AUD) return reply({ error: 'service unavailable' }, 503)
	const url = new URL(request.url)
	const origin = request.headers.get('Origin')
	if (origin !== null && origin !== url.origin)
		return reply({ error: 'invalid origin' }, 403)
	const mcpEnv = mcpEnvFor(env)
	const auth = await verifiedSubject(request, mcpEnv)
	if (auth.status === 401) return deniedResponse(auth.reason, auth.lifetime)
	if (auth.status !== 200) return reply({ error: 'unauthorized' }, auth.status)
	const assertion = request.headers.get(accessHeader) ?? ''
	const handler = createMcpHandler(() =>
		createServer({ env: mcpEnv, assertion, origin: url.origin }),
	)
	return handler.fetch(request)
}
