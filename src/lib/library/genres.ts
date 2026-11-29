const genreOptions = [
	{ value: 'manga', label: '漫画' },
	{ value: 'light-novel', label: 'ラノベ' },
	{ value: 'novel', label: '小説' },
	{ value: 'practical', label: '実用書' },
] as const

export type BookGenre = (typeof genreOptions)[number]['value']

export const genreFilterOptions = [
	{ value: 'all', label: 'すべて' },
	...genreOptions,
	{ value: 'unclassified', label: '未分類' },
] as const

export type GenreFilter = (typeof genreFilterOptions)[number]['value']

// Exact allow-list: anything else (missing, unknown or wrong type) is unclassified.
export const parseBookGenre = (value: unknown) =>
	genreOptions.find((option) => option.value === value)?.value

export const parseGenreFilter = (value: unknown) =>
	genreFilterOptions.find((option) => option.value === value)?.value
