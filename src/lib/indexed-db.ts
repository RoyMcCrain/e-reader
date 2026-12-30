import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase, OpenDBCallbacks } from 'idb'

// Shares the open/retry lifecycle while each store keeps its own schema migration.
export const cachedDatabase = <Schema extends DBSchema>(
	name: string,
	version: number,
	upgrade: NonNullable<OpenDBCallbacks<Schema>['upgrade']>,
): (() => Promise<IDBPDatabase<Schema>>) => {
	let connection: Promise<IDBPDatabase<Schema>> | undefined
	return () => {
		if (typeof indexedDB === 'undefined')
			return Promise.reject(new Error('IndexedDB unavailable'))
		connection ??= openDB<Schema>(name, version, {
			upgrade,
			blocking() {
				void connection?.then((db) => db.close())
				connection = undefined
			},
			terminated() {
				connection = undefined
			},
		}).catch((error: unknown) => {
			connection = undefined
			throw error
		})
		return connection
	}
}
