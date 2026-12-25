import {
	createRootRoute,
	HeadContent,
	Outlet,
	Scripts,
	useLocation,
	useNavigate,
} from '@tanstack/react-router'
import { lazy, Suspense, useState, useSyncExternalStore } from 'react'
import type { ComponentProps } from 'react'

import { LastSessionResume } from '#components/library/LastSessionResume'
import {
	ReaderProvider,
	useReaderApp,
} from '#components/providers/ReaderProvider'
import { ReaderLoading } from '#components/reader/ReaderLoading'
import { parseSeriesName } from '#lib/library/metadata'
import { flushPositionsForRetry } from '#lib/reader/position-retry'
import { flushPendingPositions } from '#lib/reader/positions'

import shellStyles from '#routes/__root.module.css'
import '#routes/styles.css'

// React.lazy suspends on its first render even when the chunk is already loaded,
// and React then holds the fallback for about 300 ms. Rendering the preloaded
// component directly lets the reader start as soon as the book is downloaded.
let loadedReader: typeof import('#components/reader/Reader').Reader | undefined
const loadReader = () =>
	import('#components/reader/Reader').then((module) => {
		loadedReader = module.Reader
		return { default: module.Reader }
	})
const LazyReader = lazy(loadReader)

// Picks the component once per opened reader, so a load that finishes later never remounts it.
const ReaderEntry = (props: ComponentProps<typeof LazyReader>) => {
	const [View] = useState(() => loadedReader ?? LazyReader)
	return <View {...props} />
}
// Saved books must stay readable when the network drops after the shell has loaded.
const preloadReader = () => void loadReader().catch(() => undefined)

const readerOrigin = (pathname: string) =>
	pathname === '/bookshelf' ||
	pathname === '/bookshelf/series' ||
	pathname === '/history'
		? pathname
		: undefined

const bindShell = (shell: HTMLDivElement | null) => {
	if (!shell) return
	const controller = new AbortController()
	const retry = (event: Event) =>
		flushPositionsForRetry(
			event.type,
			document.visibilityState,
			flushPendingPositions,
		)
	const { signal } = controller
	preloadReader()
	window.addEventListener('online', retry, { signal })
	window.addEventListener('pagehide', retry, { signal })
	document.addEventListener('visibilitychange', retry, { signal })
	flushPositionsForRetry(
		'online',
		document.visibilityState,
		flushPendingPositions,
	)
	return () => controller.abort()
}

const AppShell = () => {
	const { file, setFile, settings, pendingBook } = useReaderApp()
	const navigate = useNavigate()
	const { pathname, search } = useLocation()
	const active = pathname !== '/config'
	const reading = Boolean(file || pendingBook)
	const from = readerOrigin(pathname)
	const closeReader = () => {
		setFile(undefined)
		if (pathname !== '/' && !from) void navigate({ to: '/' })
	}
	return (
		<div className={shellStyles.shell} ref={bindShell}>
			{file && (
				<div
					className={shellStyles.readerShell}
					inert={!active}
					aria-hidden={!active}
				>
					<Suspense
						fallback={
							<ReaderLoading book={{ name: file.name }} onClose={closeReader} />
						}
					>
						<ReaderEntry
							file={file}
							settings={settings}
							active={active}
							onClose={closeReader}
							onNextFile={setFile}
							onSettings={() =>
								void navigate({
									to: '/config',
									search: {
										from,
										name:
											from === '/bookshelf/series'
												? parseSeriesName(search.name)
												: undefined,
										origin:
											from === '/bookshelf/series' &&
											(search.from === '/' ||
												search.from === '/bookshelf' ||
												search.from === '/history')
												? search.from
												: undefined,
									},
								})
							}
						/>
					</Suspense>
				</div>
			)}
			{pendingBook && !file && (
				<div
					className={shellStyles.readerShell}
					inert={!active}
					aria-hidden={!active}
				>
					<ReaderLoading book={pendingBook} onClose={pendingBook.cancel} />
				</div>
			)}
			{!reading && active && <LastSessionResume onOpen={setFile} />}
			<div
				hidden={Boolean(reading && active)}
				className={shellStyles.shellBody}
			>
				<Outlet />
			</div>
		</div>
	)
}

// Dev-only MSW mock toggle: `?mock=1` enables (persisted in localStorage),
// `?mock=0` disables. Env vars cannot reach import.meta.env in this stack.
const mockRequested = () => {
	const param = new URLSearchParams(window.location.search).get('mock')
	try {
		if (param === '1') window.localStorage.setItem('shiori-mock', '1')
		if (param === '0') window.localStorage.removeItem('shiori-mock')
		return window.localStorage.getItem('shiori-mock') === '1'
	} catch {
		// Blocked or full storage (SecurityError / QuotaExceededError): mock stays off.
		return false
	}
}

if (
	typeof window !== 'undefined' &&
	import.meta.env.PROD &&
	'serviceWorker' in navigator
) {
	void navigator.serviceWorker
		.register('/sw.js', { scope: '/', updateViaCache: 'none' })
		.catch((error: unknown) =>
			console.warn('Service Worker registration failed', error),
		)
}

// Dev-only readiness gate: children wait for the one-time MSW startup (or its skip).
let mockGateOpen = !import.meta.env.DEV
const mockGateListeners = new Set<() => void>()
const subscribeMockGate = (listener: () => void) => {
	mockGateListeners.add(listener)
	return () => {
		mockGateListeners.delete(listener)
	}
}
const openMockGate = () => {
	mockGateOpen = true
	for (const listener of mockGateListeners) listener()
}
const startMockGate = async () => {
	if (!mockRequested()) return
	try {
		const { startMockWorker } = await import('#mocks/browser')
		await startMockWorker()
	} catch (error: unknown) {
		console.warn('MSW mock failed', error)
	}
}
if (typeof window !== 'undefined' && import.meta.env.DEV)
	void startMockGate().finally(openMockGate)

const RootDocument = () => {
	// Server and first hydration render use the same snapshot (the gate is closed in dev).
	const mockReady = useSyncExternalStore(
		subscribeMockGate,
		() => mockGateOpen,
		() => !import.meta.env.DEV,
	)

	return (
		<html lang="ja">
			<head>
				<HeadContent />
			</head>
			<body>
				{mockReady ? (
					<ReaderProvider>
						<AppShell />
					</ReaderProvider>
				) : (
					<p>モックを準備しています…</p>
				)}
				<Scripts />
			</body>
		</html>
	)
}

export const Route = createRootRoute({
	head: () => ({
		meta: [
			{ charSet: 'utf-8' },
			{
				name: 'viewport',
				content: 'width=device-width, initial-scale=1, viewport-fit=cover',
			},
			{ title: '栞 — ブラウザー読書室' },
			{ name: 'theme-color', content: '#586d57' },
		],
		links: [
			{
				rel: 'manifest',
				href: '/manifest.webmanifest',
				crossOrigin: 'use-credentials',
			},
			{ rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
			{ rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
		],
	}),
	component: RootDocument,
})
