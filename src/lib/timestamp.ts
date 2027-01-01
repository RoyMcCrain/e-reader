import { validNonNegativeInteger } from './integer.ts'

export const validPositiveTimestamp = (value: unknown): value is number =>
	validNonNegativeInteger(value) && value > 0
