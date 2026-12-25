import { spawn } from 'node:child_process'
import { mkdir, mkdtempDisposable, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from '@playwright/test'
import { preview } from 'vite'

import { loadMockLibrary } from '../../mocks/data.ts'
import { fixtureApiPlugin } from './fixture-api.ts'
import { parseMode, type Mode } from './modes.ts'

const host = '127.0.0.1'
const port = 4187
const url = `http://${host}:${port}/bookshelf?perf=1`
const root = process.cwd()
const binDir = join(root, 'node_modules', '.bin')
const journeyScript = fileURLToPath(
	new URL('./sitespeed-journey.mjs', import.meta.url),
)

const runCli = (name: string, args: string[], env: NodeJS.ProcessEnv) =>
	new Promise<void>((resolveRun, reject) => {
		const child = spawn(name, args, { stdio: 'inherit', env })
		child.once('error', reject)
		child.once('close', (code, signal) =>
			code === 0
				? resolveRun()
				: reject(new Error(`${name} exited with ${code ?? signal}`)),
		)
	})

const cliEnv = (chromePath: string, dir: string): NodeJS.ProcessEnv => ({
	...process.env,
	PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
	CHROME_PATH: chromePath,
	PERF_RESULT_DIR: dir,
})

const runLighthouse = async (dir: string, env: NodeJS.ProcessEnv) => {
	// chrome-launcher otherwise passes a Windows profile path to Linux Chromium on WSL.
	await using profile = await mkdtempDisposable(join(tmpdir(), 'shiori-lh-'))
	await runCli(
		'lighthouse',
		[
			url,
			'--only-categories=performance',
			'--output=html',
			'--output=json',
			`--output-path=${join(dir, 'lighthouse')}`,
			`--chrome-flags=--headless --user-data-dir="${profile.path}"`,
			'--no-enable-error-reporting',
			'--quiet',
		],
		env,
	)
}

const runSitespeed = (
	dir: string,
	chromePath: string,
	env: NodeJS.ProcessEnv,
) =>
	runCli(
		'sitespeed.io',
		[
			journeyScript,
			'-n',
			'1',
			'--headless',
			'--chrome.binaryPath',
			chromePath,
			'--video',
			'false',
			'--visualMetrics',
			'false',
			'--cpu',
			'--outputFolder',
			dir,
		],
		env,
	)

// Each run gets a new folder, so older results are never overwritten.
const makeRunDir = async (mode: Mode) => {
	const stamp = new Date().toISOString().replace(/[:.]/g, '-')
	await mkdir(join(root, 'perf-results'), { recursive: true })
	const dir = resolve(root, 'perf-results', `${stamp}-${mode}`)
	await mkdir(dir)
	return dir
}

const runTools = async (mode: Mode, dir: string) => {
	const chromePath = chromium.executablePath()
	const env = cliEnv(chromePath, dir)
	if (mode === 'all' || mode === 'lighthouse') await runLighthouse(dir, env)
	if (mode === 'all' || mode === 'sitespeed')
		await runSitespeed(dir, chromePath, env)
}

const waitForInterrupt = () =>
	new Promise<void>((resolveWait) => process.once('SIGINT', resolveWait))

const printArtifacts = async (dir: string) => {
	console.log(`Run folder: ${dir}`)
	const names = await readdir(dir, { recursive: true })
	for (const name of names.filter((item) => item.endsWith('trace-1.json.gz')))
		console.log(`DevTools trace: ${join(dir, name)}`)
}

// Preview serves the existing production build, so a missing build fails early.
const assertBuilt = async () => {
	const built = await stat(join(root, 'dist')).catch(() => undefined)
	if (!built?.isDirectory())
		throw new Error('dist/ is missing; run vp build first')
}

const main = async () => {
	const mode = parseMode(process.argv[2])
	await assertBuilt()
	const dir = await makeRunDir(mode)
	await loadMockLibrary()
	const server = await preview({
		preview: { host, port, strictPort: true, open: false },
		plugins: [fixtureApiPlugin()],
	})
	try {
		if (mode === 'devtools') {
			console.log(`Fixture: ${url} (Ctrl+C to stop)`)
			await waitForInterrupt()
		} else await runTools(mode, dir)
	} finally {
		await server.close()
	}
	await printArtifacts(dir)
}

main().catch((error: unknown) => {
	console.error(error)
	process.exitCode = 1
})
