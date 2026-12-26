import { defineConfig } from 'vite-plus'

export default defineConfig({
	envDir: false,
	resolve: {
		tsconfigPaths: true,
	},
	test: {
		environment: 'node',
		include: ['src/**/*.test.ts'],
		exclude: ['**/node_modules/**', 'src/server/*-{d1,r2}.test.ts'],
	},
})
