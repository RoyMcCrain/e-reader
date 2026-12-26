const knownIds = new WeakMap<File, string>()

// Files fetched from the catalog already have a known ID, so opening them need not hash their bytes.
export const rememberBookId = (file: File, id: string) => {
	knownIds.set(file, id)
}

export const knownBookId = (file: File) => knownIds.get(file)
