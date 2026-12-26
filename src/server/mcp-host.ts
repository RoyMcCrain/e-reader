// Kept free of the MCP SDK so the global Start middleware does not bundle it.
export const MCP_HOST = 'reader-mcp.rrrr.dev'

const localHostnames = ['localhost', '127.0.0.1']

// The MCP host serves only /mcp, and no other host serves /mcp.
export const hostAllowsPath = (url: URL) => {
	if (url.pathname === '/__void/ready') return true
	if (url.hostname === MCP_HOST) return url.pathname === '/mcp'
	if (localHostnames.includes(url.hostname)) return true
	return url.pathname !== '/mcp'
}
