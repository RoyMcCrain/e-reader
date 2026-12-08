import { expect, test, vi } from 'vite-plus/test'

import { notifyCatalogDenied, subscribeCatalogDenied } from './catalog-access'

test('a denial clears mounted screens, not ones that have already unmounted', () => {
	const mounted = vi.fn()
	const unmounted = vi.fn()
	const stop = subscribeCatalogDenied(mounted)
	const unmount = subscribeCatalogDenied(unmounted)
	try {
		unmount()
		notifyCatalogDenied()
		expect(mounted).toHaveBeenCalledOnce()
		expect(unmounted).not.toHaveBeenCalled()
	} finally {
		stop()
	}
})
