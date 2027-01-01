export const coarsePointerQuery = '(pointer: coarse)'

export const coarsePointer = () =>
	globalThis.matchMedia?.(coarsePointerQuery).matches ?? false
