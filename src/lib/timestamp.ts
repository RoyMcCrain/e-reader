import { validNonNegativeInteger } from './integer.ts'

export const validPositiveTimestamp = (value: unknown): value is number =>
	validNonNegativeInteger(value) && value > 0

export const currentUnixSeconds = () => Math.floor(Date.now() / 1000)
