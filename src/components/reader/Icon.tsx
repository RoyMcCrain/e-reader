import type { ReactNode } from 'react'

const paths: Record<string, ReactNode> = {
	'skip-back': (
		<>
			<path d="M6 5v14" />
			<path d="M18 5 9 12l9 7V5Z" />
		</>
	),
	'skip-forward': (
		<>
			<path d="M18 5v14" />
			<path d="m6 5 9 7-9 7V5Z" />
		</>
	),
	'arrow-right': (
		<>
			<path d="M5 12h14" />
			<path d="m13 6 6 6-6 6" />
		</>
	),
	up: (
		<>
			<path d="M12 19V5" />
			<path d="m5 12 7-7 7 7" />
		</>
	),
	close: (
		<>
			<path d="m6 6 12 12M18 6 6 18" />
		</>
	),
	check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
	circle: <circle cx="12" cy="12" r="8" />,
	clock: (
		<>
			<circle cx="12" cy="12" r="8" />
			<path d="M12 8v4l2.5 2.5" />
		</>
	),
	alert: (
		<>
			<path d="M12 4 3.5 19.5h17L12 4Z" />
			<path d="M12 10v4" />
			<path d="M12 17h.01" />
		</>
	),
	login: (
		<>
			<path d="M14 4H6v16h8" />
			<path d="M10 12h10" />
			<path d="m17 9 3 3-3 3" />
		</>
	),
	bookmark: <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />,
	'folder-open': (
		<path d="M3 19V7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v2M3 19l3-8h16l-3 8H3Z" />
	),
	'panel-top-open': (
		<>
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<path d="M3 9h18M9 13l3 3 3-3" />
		</>
	),
	'panel-top-close': (
		<>
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<path d="M3 9h18M9 16l3-3 3 3" />
		</>
	),
	play: <path d="m8 5 11 7-11 7V5Z" />,
	'panel-bottom-open': (
		<>
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<path d="M3 15h18M9 11l3-3 3 3" />
		</>
	),
	'panel-bottom-close': (
		<>
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<path d="M3 15h18M9 8l3 3 3-3" />
		</>
	),
	pencil: (
		<>
			<path d="M4 20h4L19 9l-4-4L4 16v4Z" />
			<path d="m13.5 6.5 4 4" />
		</>
	),
	toc: (
		<>
			<path d="M8 6h12M8 12h12M8 18h12" />
			<path d="M3 6h.01M3 12h.01M3 18h.01" />
		</>
	),
	'margin-all': (
		<>
			<path d="m21 21-6-6" />
			<path d="M21 16.2V21h-4.8" />
			<path d="m3 3 6 6" />
			<path d="M3 7.8V3h4.8" />
			<path d="m21 3-6 6" />
			<path d="M16.2 3H21v4.8" />
			<path d="m3 21 6-6" />
			<path d="M7.8 21H3v-4.8" />
		</>
	),
	'margin-axes': (
		<>
			<path d="m5 9-3 3 3 3" />
			<path d="m9 5 3-3 3 3" />
			<path d="m15 19-3 3-3-3" />
			<path d="m19 9 3 3-3 3" />
			<path d="M2 12h20" />
			<path d="M12 2v20" />
		</>
	),
	'margin-individual': (
		<>
			<path d="m9 4 3-3 3 3" />
			<path d="M12 1v4" />
			<path d="m9 20 3 3 3-3" />
			<path d="M12 19v4" />
			<path d="m4 9-3 3 3 3" />
			<path d="M1 12h4" />
			<path d="m20 9 3 3-3 3" />
			<path d="M19 12h4" />
		</>
	),
	settings: (
		<>
			<circle cx="12" cy="12" r="3" />
			<path d="M10 3h4v2.5l1.4.6 1.8-1.8 2.5 2.5-1.8 1.8.6 1.4H21v4h-2.5l-.6 1.4 1.8 1.8-2.5 2.5-1.8-1.8-1.4.6V21h-4v-2.5l-1.4-.6-1.8 1.8-2.5-2.5 1.8-1.8L5.5 14H3v-4h2.5l.6-1.4-1.8-1.8 2.5-2.5 1.8 1.8L10 5.5Z" />
		</>
	),
}

interface IconProps {
	name: keyof typeof paths
}

export const Icon = ({ name }: IconProps) => (
	<svg
		viewBox="0 0 24 24"
		width="20"
		height="20"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.8"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		{paths[name]}
	</svg>
)
