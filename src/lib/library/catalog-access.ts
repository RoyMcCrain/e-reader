// Browser-only fan-out for catalog access denials. Screens keep the catalog in
// local state, so a Query cache eviction alone does not clear what they show.
type DenialListener = () => void

const listeners = new Set<DenialListener>()

// Registers a listener for denials and returns the function that unregisters it.
export const subscribeCatalogDenied = (listener: DenialListener) => {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}

// Tells every mounted catalog screen to drop its cloud state immediately.
export const notifyCatalogDenied = () => {
	// Copy first so a listener that unsubscribes does not skip the others.
	for (const listener of [...listeners]) listener()
}
