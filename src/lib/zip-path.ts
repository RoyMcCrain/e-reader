export const zipBaseName = (path: string) => path.split('/').at(-1) ?? ''

export const isHiddenZipPath = (path: string) =>
	path.split('/').some((part) => part === '__MACOSX' || part.startsWith('.'))

export const compareZipPaths = (left: string, right: string) =>
	left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
