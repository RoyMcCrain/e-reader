import { useHydrated } from '@tanstack/react-router'
import { createContext, useContext, useMemo, useRef, useState } from 'react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'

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

export const ReaderProvider = ({ children }: ReaderProviderProps) => {
	const [file, setFile] = useState<File | undefined>()
	const [pendingBook, setPendingBook] = useState<PendingBook | undefined>()
	const hydrated = useHydrated()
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
		[file, pendingBook, visibleSettings],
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
