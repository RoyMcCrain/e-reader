// Retry events normally wait until the page is visible, but pagehide must still
// flush: a page can already be hidden when the final unload event arrives.
export const flushPositionsForRetry = (
	eventType: string,
	visibilityState: DocumentVisibilityState,
	flush: () => Promise<void>,
) => {
	if (visibilityState === 'hidden' && eventType !== 'pagehide') return
	void flush().catch(() => {})
}
