// Books the journey searches and opens. Timeouts are in milliseconds.
export const perfTargets = {
	sample: {
		name: '海辺の図書館.epub',
		shelfName: '海辺の図書館.epub',
		search: '海辺',
		turns: 3,
		timeout: 15000,
	},
	large: {
		name: '大容量サンプル.epub',
		// The open target is deep in the shelf; this first-series card measures initial shelf rendering.
		shelfName: '01_シリーズ1.epub',
		search: '大容量サンプル',
		turns: 10,
		timeout: 60000,
	},
}

export type PerfTargetName = keyof typeof perfTargets

const targetNames = Object.keys(perfTargets)

export const parseTargetName = (value: string | undefined): PerfTargetName => {
	if (value === undefined) return 'sample'
	if (targetNames.includes(value)) return value as PerfTargetName
	throw new Error(
		`Unknown PERF_TARGET: ${value}. Use one of: ${targetNames.join(', ')}`,
	)
}
