import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { parseTargetName, perfTargets } from './targets.ts'

// Runs in the sitespeed.io (Browsertime) Node process against the local fixture.
// Only the Browsertime methods used here are typed.
interface Commands {
	js: { run(script: string): Promise<unknown> }
	wait: {
		bySelector(selector: string, timeout: number): Promise<unknown>
		byCondition(script: string, timeout: number): Promise<unknown>
	}
	press(key: string): Promise<unknown>
	measure: {
		start(name: string): Promise<unknown>
		stop(): Promise<unknown>
	}
	navigate(url: string): Promise<unknown>
	cdp: { send(command: string, args: object): Promise<unknown> }
}

interface Timing {
	name: string
	startTime: number
	duration: number
}

interface Steps {
	shelfReady: number
	search: number
	open: number
	longTasks: number[]
}

// Describes one user step. The page clock measures it, so tool polling is excluded.
interface StepScript {
	name: string
	// Runs before the observers start, so it is not timed.
	setup?: string
	// Runs right after the start time is recorded.
	action?: string
	condition: string
}

const origin = 'http://127.0.0.1:4187'
// PERF_TARGET is set by run.ts; only fixed names from perfTargets are accepted.
const target = perfTargets[parseTargetName(process.env.PERF_TARGET)]
const timeout = target.timeout
const turnCount = target.turns
const turnName = 'shiori.reader.turn.epub'
const sampleButton = `button[aria-label^="${target.name}、EPUB"]`
const shelfButton = `button[aria-label^="${target.shelfName}、EPUB"]`
const searchInput = '#bookshelf-footer input[type="search"]'
const readerSlider = '[role="slider"][aria-label="読書の進捗"]'
const requiredTimings = [
	'shiori.catalog.fetch',
	'shiori.book.download',
	'shiori.reader.open',
	turnName,
]

const countExpression = (name: string) =>
	`performance.getEntriesByName('${name}', 'measure').length`

// Every visible book card must be the sample EPUB, and at least one must exist.
const onlySampleShown = `(() => {
	const labels = [...document.querySelectorAll('button[aria-label*="、EPUB"], button[aria-label*="、ZIP"]')]
		.map((button) => button.getAttribute('aria-label'))
	return labels.length > 0 && labels.every((label) => label.startsWith('${target.name}、EPUB'))
})()`

// Returns only the fields the result file needs, as a JSON string.
const timingsScript = `return JSON.stringify(performance.getEntriesByType('measure')
	.filter((entry) => entry.name.startsWith('shiori.'))
	.map(({ name, startTime, duration }) => ({ name, startTime, duration })))`

// Runs at document start of every page load. The journey script only runs after
// browsertime's fixed waits, so the shelf-ready time must be recorded by the page itself.
const pageStartScript = `window.__shioriLongTasks = []
new PerformanceObserver((list) => {
	for (const entry of list.getEntries()) window.__shioriLongTasks.push(Math.round(entry.duration))
}).observe({ type: 'longtask', buffered: true })
const shelfWatcher = new MutationObserver(() => {
	if (!document.querySelector(${JSON.stringify(shelfButton)})) return
	window.__shioriShelfReady = Math.round(performance.now() * 10) / 10
	shelfWatcher.disconnect()
})
shelfWatcher.observe(document, { childList: true, subtree: true })`

// Resolves with the elapsed milliseconds once the condition holds, or rejects on timeout.
// The MutationObserver catches DOM changes; the short poll catches non-DOM conditions.
const stepScript = ({
	name,
	setup = '',
	action = '',
	condition,
}: StepScript) => `return new Promise((resolve, reject) => {
	${setup}
	let startTime = 0
	let done = false
	const finish = (settle) => {
		if (done) return
		done = true
		observer.disconnect()
		clearInterval(poll)
		clearTimeout(timer)
		settle()
	}
	const check = () => {
		if (!done && (${condition}))
			finish(() => resolve(Math.round((performance.now() - startTime) * 10) / 10))
	}
	const observer = new MutationObserver(check)
	const poll = setInterval(check, 10)
	const timer = setTimeout(() => finish(() => reject(new Error(${JSON.stringify(`Timed out: ${name}`)}))), ${timeout})
	observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true })
	try {
		startTime = performance.now()
		${action}
	} catch (error) {
		finish(() => reject(error))
		return
	}
	check()
})`

const searchStep: StepScript = {
	name: 'search',
	setup: `document.querySelector(${JSON.stringify(searchInput)}).focus()`,
	// insertText fires a real input event, which React handles.
	action: `document.execCommand('insertText', false, ${JSON.stringify(target.search)})`,
	condition: onlySampleShown,
}

const openStep: StepScript = {
	name: 'open',
	action: `document.querySelector(${JSON.stringify(sampleButton)}).click()`,
	condition: `${countExpression('shiori.reader.open')} > 0`,
}

const runStep = async (
	commands: Commands,
	step: StepScript,
): Promise<number> => {
	const value = await commands.js.run(stepScript(step))
	if (typeof value !== 'number' || !Number.isFinite(value))
		throw new Error(`Unexpected timing for ${step.name}`)
	return value
}

// Waits for the time the page recorded, so tool polling does not affect the value.
const readShelfReady = async (commands: Commands) => {
	await commands.wait.byCondition(
		'window.__shioriShelfReady !== undefined',
		timeout,
	)
	const value = await commands.js.run('return window.__shioriShelfReady')
	if (typeof value !== 'number') throw new Error('Unexpected shelf-ready time')
	return value
}

const readCount = async (commands: Commands, name: string): Promise<number> => {
	const value = await commands.js.run(`return ${countExpression(name)}`)
	if (typeof value !== 'number') throw new Error(`Unexpected count for ${name}`)
	return value
}

// Sends PageDown and waits for one more recorded turn, so the spinner never counts.
const turnPage = async (commands: Commands) => {
	const before = await readCount(commands, turnName)
	await commands.press('PAGE_DOWN')
	await commands.wait.byCondition(
		`Boolean(${countExpression(turnName)} > ${before})`,
		timeout,
	)
}

const isTiming = (value: unknown): value is Timing =>
	typeof value === 'object' &&
	value !== null &&
	'name' in value &&
	'startTime' in value &&
	'duration' in value &&
	typeof value.name === 'string' &&
	typeof value.startTime === 'number' &&
	typeof value.duration === 'number'

const readTimings = async (commands: Commands): Promise<Timing[]> => {
	const text = await commands.js.run(timingsScript)
	if (typeof text !== 'string') throw new Error('Timings are not a string')
	const parsed: unknown = JSON.parse(text)
	if (!Array.isArray(parsed) || !parsed.every(isTiming))
		throw new Error('Timings have an unexpected shape')
	return parsed
}

const readLongTasks = async (commands: Commands): Promise<number[]> => {
	const value = await commands.js.run('return window.__shioriLongTasks')
	if (!Array.isArray(value) || !value.every((item) => typeof item === 'number'))
		throw new Error('Long tasks have an unexpected shape')
	return value
}

const checkTimings = (timings: Timing[]) => {
	for (const name of requiredTimings)
		if (!timings.some((timing) => timing.name === name))
			throw new Error(`Missing user timing: ${name}`)
	const turns = timings.filter((timing) => timing.name === turnName).length
	if (turns < turnCount)
		throw new Error(`Expected ${turnCount} turn timings, got ${turns}`)
}

const writeResult = async (file: string, value: unknown) => {
	const dir = process.env.PERF_RESULT_DIR
	if (!dir) throw new Error('PERF_RESULT_DIR is not set')
	await writeFile(join(dir, file), `${JSON.stringify(value, null, 2)}\n`)
}

const exportTimings = async (commands: Commands) => {
	const timings = await readTimings(commands)
	checkTimings(timings)
	await writeResult('shiori-timings.json', timings)
}

const exportSteps = async (
	commands: Commands,
	steps: Omit<Steps, 'longTasks'>,
) =>
	writeResult('shiori-steps.json', {
		...steps,
		longTasks: await readLongTasks(commands),
	} satisfies Steps)

export default async function journey(_context: unknown, commands: Commands) {
	await commands.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
		source: pageStartScript,
	})
	await commands.measure.start('shiori-journey')
	await commands.navigate(`${origin}/bookshelf?perf=1`)
	const shelfReady = await readShelfReady(commands)
	const search = await runStep(commands, searchStep)
	const open = await runStep(commands, openStep)
	await commands.wait.bySelector(readerSlider, timeout)
	for (let turn = 0; turn < turnCount; turn++) await turnPage(commands)
	await exportTimings(commands)
	await exportSteps(commands, { shelfReady, search, open })
	await commands.measure.stop()
}
