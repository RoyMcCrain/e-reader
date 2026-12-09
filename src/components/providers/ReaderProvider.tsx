import { useHydrated } from '@tanstack/react-router'
import {
	createContext,
	useCallback,
	useContext,
	useMemo,
	useRef,
	useState,
} from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'

import { readLastSession, type LastSession } from '#lib/reader/last-session'
import {
	DEFAULT_SETTINGS,
	normalizeSettings,
	readSettings,
	writeSettings,
	type ReaderSettings,
} from '#lib/reader/preferences'

export interface PendingBook {
	name: string
	cancel: () => void
}

interface ReaderApp {
	lastSession: LastSession | undefined
	resumeCollapsed: boolean
	toggleResume: () => void
	file: File | undefined
	setFile: (file: File | undefined) => void
	pendingBook: PendingBook | undefined
	setPendingBook: Dispatch<SetStateAction<PendingBook | undefined>>
	settings: ReaderSettings
	updateSettings: (patch: Partial<ReaderSettings>) => void
	resetSettings: () => void
}

interface ReaderProviderProps {
	children: ReactNode
}

const ReaderContext = createContext<ReaderApp | undefined>(undefined)
const resumeCollapsedStorageKey = 'shiori.reader.resume-collapsed.v1'

const readResumeCollapsed = () => {
	if (typeof window === 'undefined') return false
	try {
		return globalThis.localStorage?.getItem(resumeCollapsedStorageKey) === '1'
	} catch {
		return false
	}
}

export const ReaderProvider = ({ children }: ReaderProviderProps) => {
	const [file, setFile] = useState<File | undefined>()
	const [pendingBook, setPendingBook] = useState<PendingBook | undefined>()
	const hydrated = useHydrated()
	const [resumeCollapsed, setResumeCollapsed] = useState(readResumeCollapsed)
	const lastSession = useMemo(
		() => (hydrated && !file && !pendingBook ? readLastSession() : undefined),
		[hydrated, file, pendingBook],
	)
	const toggleResume = useCallback(() => {
		const next = !resumeCollapsed
		setResumeCollapsed(next)
		try {
			globalThis.localStorage?.setItem(
				resumeCollapsedStorageKey,
				next ? '1' : '0',
			)
		} catch {
			// Storage can be disabled or full; the toggle still works in memory.
		}
	}, [resumeCollapsed])
	const [settings, setSettings] = useState<ReaderSettings>(() =>
		typeof window === 'undefined' ? DEFAULT_SETTINGS : readSettings(),
	)
	const latestSettings = useRef(settings)
	// Defaults until hydration so SSR and the first client render agree.
	const visibleSettings = hydrated ? settings : DEFAULT_SETTINGS

	const commitSettings = (next: ReaderSettings) => {
		latestSettings.current = next
		writeSettings(next)
		setSettings(next)
	}

	const value = useMemo<ReaderApp>(
		() => ({
			lastSession,
			resumeCollapsed: hydrated && resumeCollapsed,
			toggleResume,
			file,
			setFile,
			pendingBook,
			setPendingBook,
			settings: visibleSettings,
			updateSettings: (patch) =>
				commitSettings(
					normalizeSettings({ ...latestSettings.current, ...patch }),
				),
			resetSettings: () => commitSettings(DEFAULT_SETTINGS),
		}),
		[
			file,
			pendingBook,
			visibleSettings,
			lastSession,
			hydrated,
			resumeCollapsed,
			toggleResume,
		],
	)
	return (
		<ReaderContext.Provider value={value}>{children}</ReaderContext.Provider>
	)
}

export const useReaderApp = () => {
	const value = useContext(ReaderContext)
	if (!value) throw new Error('useReaderApp must be used inside ReaderProvider')
	return value
}
