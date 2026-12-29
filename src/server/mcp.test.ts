import {
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from 'vite-plus/test'

import {
	accessEnv,
	audience,
	fixedNow,
	requestFor,
	resetJwks,
	serviceTokenId,
	setupJwks,
	tokenFor,
} from '#server/access-fixture.ts'
import { handleLibrary, type LibraryEnv } from '#server/library.ts'
import { hostAllowsPath } from '#server/mcp-host.ts'
import { handleMcp } from '#server/mcp.ts'

const mcpAudience = 'mcp-audience'
const bookStore = {
	get: async () => null,
	head: async () => null,
	put: async () => undefined,
}

const mcpEnv = (overrides: Partial<LibraryEnv> = {}): LibraryEnv => ({
	...accessEnv({ ACCESS_MCP_AUD: mcpAudience }),
	BOOKS: bookStore,
	...overrides,
})

const mcpRequest = async (token?: string, origin?: string) => {
	const request = await requestFor('/mcp', token)
	const headers = new Headers(request.headers)
	if (origin) headers.set('Origin', origin)
	headers.set('Content-Type', 'application/json')
	headers.set('Accept', 'application/json, text/event-stream')
	return new Request('https://reader-mcp.rrrr.dev/mcp', {
		method: 'POST',
		headers,
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/list',
			params: {},
		}),
	})
}

describe('handleMcp', () => {
	beforeEach(async () => {
		await setupJwks()
		vi.spyOn(console, 'warn').mockImplementation(() => undefined)
	})
	afterEach(() => {
		resetJwks()
		vi.restoreAllMocks()
	})

	test('accepts an MCP token with a 14-day lifetime', async () => {
		const token = await tokenFor({
			aud: mcpAudience,
			exp: fixedNow / 1000 + 14 * 86_400,
		})
		const response = await handleMcp(await mcpRequest(token), mcpEnv())
		expect(response.status).toBe(200)
	})

	test('refuses an MCP token beyond the 14-day lifetime', async () => {
		const token = await tokenFor({
			aud: mcpAudience,
			exp: fixedNow / 1000 + 14 * 86_400 + 1,
		})
		const response = await handleMcp(await mcpRequest(token), mcpEnv())
		expect(response.status).toBe(401)
		expect(await response.json()).toEqual({ error: 'unauthorized' })
		expect(console.warn).toHaveBeenCalledWith({
			event: 'mcp_access_denied',
			reason: 'lifetime_exceeded',
			lifetime: 14 * 86_400 + 1,
		})
	})

	test.each([
		{ name: 'missing iat', claims: { iat: undefined }, reason: 'iat_invalid' },
		{ name: 'missing exp', claims: { exp: undefined }, reason: 'exp_invalid' },
		{ name: 'missing sub', claims: { sub: undefined }, reason: 'sub_invalid' },
		{
			name: 'iat 61 seconds in the future',
			claims: { iat: fixedNow / 1000 + 61 },
			reason: 'iat_future',
		},
	])('refuses a token with $name', async ({ claims, reason }) => {
		const token = await tokenFor({ aud: mcpAudience, ...claims })
		const response = await handleMcp(await mcpRequest(token), mcpEnv())
		expect(response.status).toBe(401)
		expect(await response.json()).toEqual({ error: 'unauthorized' })
		expect(console.warn).toHaveBeenCalledWith({
			event: 'mcp_access_denied',
			reason,
		})
	})

	test('keeps the reader lifetime limit with the MCP audience configured', async () => {
		const token = await tokenFor({ exp: fixedNow / 1000 + 86_401 })
		const response = await handleLibrary(
			await requestFor('/api/books', token),
			mcpEnv({ ACCESS_AUD: audience }),
		)
		expect(response.status).toBe(401)
	})

	test('refuses a reader-audience token and a missing MCP audience', async () => {
		const readerToken = await tokenFor()
		const mcpToken = await tokenFor({ aud: mcpAudience })
		const reader = await handleMcp(await mcpRequest(readerToken), mcpEnv())
		const missing = await handleMcp(
			await mcpRequest(mcpToken),
			mcpEnv({ ACCESS_MCP_AUD: undefined }),
		)
		expect(reader.status).toBe(401)
		expect(console.warn).toHaveBeenCalledWith({
			event: 'mcp_access_denied',
			reason: 'claim_invalid:aud',
		})
		expect(missing.status).toBe(503)
	})

	test('refuses a service token even when it is allowed for the reader API', async () => {
		const serviceClaims = {
			email: undefined,
			sub: '',
			common_name: serviceTokenId,
			aud: mcpAudience,
		}
		const response = await handleMcp(
			await mcpRequest(await tokenFor(serviceClaims)),
			mcpEnv({ ACCESS_ALLOWED_SERVICE_TOKEN: serviceTokenId }),
		)
		expect(response.status).toBe(403)
	})

	test('returns 403 for another email and 401 without a token', async () => {
		const other = await handleMcp(
			await mcpRequest(
				await tokenFor({ aud: mcpAudience, email: 'other@example.com' }),
			),
			mcpEnv(),
		)
		const anonymous = await handleMcp(await mcpRequest(), mcpEnv())
		expect(other.status).toBe(403)
		expect(anonymous.status).toBe(401)
		expect(await anonymous.json()).toEqual({ error: 'unauthorized' })
		expect(console.warn).toHaveBeenCalledWith({
			event: 'mcp_access_denied',
			reason: 'assertion_missing',
		})
	})

	test('refuses a foreign origin before authentication', async () => {
		const response = await handleMcp(
			await mcpRequest(
				await tokenFor({ aud: mcpAudience }),
				'https://evil.example',
			),
			mcpEnv(),
		)
		expect(response.status).toBe(403)
	})

	test('an MCP-audience token is refused by the reader API with the normal env', async () => {
		const mcpToken = await tokenFor({ aud: mcpAudience })
		const response = await handleLibrary(
			await requestFor('/api/books', mcpToken),
			mcpEnv({
				ACCESS_AUD: audience,
				ACCESS_TEAM_DOMAIN: 'server-unit.cloudflareaccess.com',
			}),
		)
		expect(response.status).toBe(401)
	})
})

describe('hostAllowsPath', () => {
	test('serves only /mcp on the MCP host and keeps the readiness path everywhere', () => {
		expect(hostAllowsPath(new URL('https://reader-mcp.rrrr.dev/mcp'))).toBe(
			true,
		)
		expect(hostAllowsPath(new URL('https://reader-mcp.rrrr.dev/'))).toBe(false)
		expect(
			hostAllowsPath(new URL('https://reader-mcp.rrrr.dev/__void/ready')),
		).toBe(true)
	})

	test('keeps /mcp off the reader host and allows every path on localhost', () => {
		expect(hostAllowsPath(new URL('https://reader.rrrr.dev/mcp'))).toBe(false)
		expect(hostAllowsPath(new URL('https://reader.rrrr.dev/api/books'))).toBe(
			true,
		)
		expect(hostAllowsPath(new URL('http://localhost:5173/mcp'))).toBe(true)
		expect(hostAllowsPath(new URL('http://127.0.0.1:5173/'))).toBe(true)
	})
})
