interface Rect {
	left: number
	top: number
	width: number
	height: number
}

const maxTiltDeg = 10

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

// Maps a pointer to a card lean (degrees) and a glare position (percent).
// The card's edge nearest the pointer tips toward the viewer.
export const coverTilt = (rect: Rect, clientX: number, clientY: number) => {
	const x = clamp01((clientX - rect.left) / rect.width)
	const y = clamp01((clientY - rect.top) / rect.height)
	return {
		rotateX: (0.5 - y) * 2 * maxTiltDeg,
		rotateY: (x - 0.5) * 2 * maxTiltDeg,
		glareX: x * 100,
		glareY: y * 100,
	}
}
