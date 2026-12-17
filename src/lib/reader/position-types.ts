export interface SendingPosition {
	cfi: string
	mutationId: string
	baseRevision: number
}

export interface SavedPosition {
	bookId: string
	cfi: string
	revision: number
	mutationId: string
	baseRevision: number
	pending: boolean
	conflict?: RemotePosition | null
	sending?: SendingPosition
}

export interface RemotePosition {
	cfi: string
	revision: number
	mutationId: string
}

export type SyncStatus = 'synced' | 'pending' | 'auth' | 'conflict'
