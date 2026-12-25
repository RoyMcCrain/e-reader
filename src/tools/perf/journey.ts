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
	click: { bySelector(selector: string): Promise<unknown> }
	addText: { bySelector(text: string, selector: string): Promise<unknown> }
	press(key: string): Promise<unknown>
	measure: {
		start(name: string): Promise<unknown>
		stop(): Promise<unknown>
	}
	navigate(url: string): Promise<unknown>
}

interface Timing {
	name: string
	startTime: number
	duration: number
}

const origin = 'http://127.0.0.1:4187'
// PERF_TARGET is set by run.ts; only fixed names from perfTargets are accepted.
const target = perfTargets[parseTargetName(process.env.PERF_TARGET)]
const timeout = target.timeout
const turnCount = target.turns
const turnName = 'shiori.reader.turn.epub'
const sampleButton = `button[aria-label^="${target.name}、EPUB"]`
const searchInput = '#bookshelf-footer input[type="search"]'
const readerSlider = '[role="slider"][aria-label="読書の進捗"]'
const requiredTimings = [
	'shiori.catalog.fetch',
	'shiori.book.download',
	'shiori.book.hash',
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

const checkTimings = (timings: Timing[]) => {
	for (const name of requiredTimings)
		if (!timings.some((timing) => timing.name === name))
			throw new Error(`Missing user timing: ${name}`)
	const turns = timings.filter((timing) => timing.name === turnName).length
	if (turns < turnCount)
		throw new Error(`Expected ${turnCount} turn timings, got ${turns}`)
}

const exportTimings = async (commands: Commands) => {
	const timings = await readTimings(commands)
	checkTimings(timings)
	const dir = process.env.PERF_RESULT_DIR
	if (!dir) throw new Error('PERF_RESULT_DIR is not set')
	await writeFile(
		join(dir, 'shiori-timings.json'),
		`${JSON.stringify(timings, null, 2)}\n`,
	)
}

export default async function journey(_context: unknown, commands: Commands) {
	await commands.measure.start('shiori-journey')
	await commands.navigate(`${origin}/bookshelf?perf=1`)
	await commands.wait.bySelector(sampleButton, timeout)
	await commands.addText.bySelector(target.search, searchInput)
	await commands.wait.byCondition(`Boolean(${onlySampleShown})`, timeout)
	await commands.click.bySelector(sampleButton)
	await commands.wait.bySelector(readerSlider, timeout)
	await commands.wait.byCondition(
		`Boolean(${countExpression('shiori.reader.open')} > 0)`,
		timeout,
	)
	for (let turn = 0; turn < turnCount; turn++) await turnPage(commands)
	await exportTimings(commands)
	await commands.measure.stop()
}
