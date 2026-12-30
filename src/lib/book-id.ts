// No flags: JSON Schema export cannot represent them.
export const bookIdPattern = /^[0-9a-f]{64}$/

export const validBookId = (value: unknown): value is string =>
	typeof value === 'string' && bookIdPattern.test(value)

const knownIds = new WeakMap<File, string>()

// Files fetched from the catalog already have a known ID, so opening them need not hash their bytes.
export const rememberBookId = (file: File, id: string) => {
	knownIds.set(file, id)
}

export const knownBookId = (file: File) => knownIds.get(file)
