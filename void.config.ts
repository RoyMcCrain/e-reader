import { defineConfig } from 'void/config'

export default defineConfig({
	target: 'cloudflare',
	cloudflare: {
		name: 'e-reader',
		account_id: '8da37f2c68005226e55dffb2ffc7664b',
		workers_dev: false,
		preview_urls: false,
		routes: [
			{ pattern: 'reader.rrrr.dev', custom_domain: true },
			{ pattern: 'reader-mcp.rrrr.dev', custom_domain: true },
		],
		r2_buckets: [{ binding: 'BOOKS', bucket_name: 'e-reader-books' }],
		images: { binding: 'IMAGES' },
	},
	inference: { bindings: { storage: 'BOOKS', db: true } },
	worker: {
		compatibility_date: '2026-11-14',
		compatibility_flags: ['nodejs_compat'],
		vars: {
			ACCESS_TEAM_DOMAIN: 'rrrr-dev.cloudflareaccess.com',
			ACCESS_AUD:
				'943508cde46e7c9ea10fa8a59b94daa182009b2c0e50a741a2fd55b0d12233b9',
			ACCESS_MCP_AUD:
				'5b48af2498a3ea728eb1b50ce7d3a3b6b3e79ceb7ead532569bafbf26f2b3a66',
		},
	},
})
