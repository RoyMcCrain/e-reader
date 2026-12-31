let collator: Intl.Collator | undefined

export const compareNaturalText = (left: string, right: string) => {
	collator ??= new Intl.Collator('ja', {
		numeric: true,
		sensitivity: 'base',
	})
	return collator.compare(left, right)
}
