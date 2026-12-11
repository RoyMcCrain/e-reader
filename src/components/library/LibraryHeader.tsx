import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { LocalFileButton } from '#components/library/LocalFileButton'
import { Icon } from '#components/reader/Icon'

import styles from '#components/library/LibraryHeader.module.css'

type HeaderPage = '/' | '/bookshelf' | '/history'

interface LibraryHeaderProps {
	current: HeaderPage
	children?: ReactNode
}

export const LibraryHeader = ({ current, children }: LibraryHeaderProps) => (
	<header className={styles.header}>
		<a className={styles.brand} href="/">
			<strong className={styles.mark}>栞</strong>
			<span>BOOKSHELF</span>
		</a>
		<nav className={styles.shelfNav} aria-label="メインナビゲーション">
			{current !== '/bookshelf' && (
				<Link
					to="/bookshelf"
					search={{ from: undefined }}
					aria-label="本棚"
					title="本棚"
				>
					<Icon name="toc" />
				</Link>
			)}
			{current !== '/history' && (
				<Link to="/history" aria-label="履歴" title="履歴">
					<Icon name="clock" />
				</Link>
			)}
			<LocalFileButton iconOnly />
			{children}
			<Link
				to="/config"
				search={{
					from: current === '/' ? undefined : current,
					name: undefined,
					origin: undefined,
				}}
				aria-label="設定"
				title="設定"
			>
				<Icon name="settings" />
			</Link>
		</nav>
	</header>
)
