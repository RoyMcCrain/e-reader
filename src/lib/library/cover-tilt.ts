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

export interface DeviceTilt {
	x: number
	y: number
}

// Degrees away from the resting pose that give a full lean.
const deviceRangeDeg = 18
// Per reading, the rest drifts toward the held pose so a steady grip settles
// flat again; matches img-auto-parallax so the card and the image agree.
const restFollow = 0.02

// Device orientation (beta/gamma) in screen axes: x = right, y = down.
export const screenTilt = (beta: number, gamma: number, angle: number) => {
	if (angle === 90) return { x: beta, y: -gamma }
	if (angle === 270) return { x: -beta, y: gamma }
	if (angle === 180) return { x: -gamma, y: -beta }
	return { x: gamma, y: beta }
}

// Treats the tilt from rest like a pointer over a virtual card, so a phone
// leans the cover the same way a mouse does.
export const followDeviceTilt = (
	rest: DeviceTilt | undefined,
	reading: DeviceTilt,
) => {
	const base = rest ?? reading
	const next = {
		x: base.x + (reading.x - base.x) * restFollow,
		y: base.y + (reading.y - base.y) * restFollow,
	}
	const virtualCard = {
		left: -deviceRangeDeg,
		top: -deviceRangeDeg,
		width: deviceRangeDeg * 2,
		height: deviceRangeDeg * 2,
	}
	return {
		rest: next,
		tilt: coverTilt(virtualCard, reading.x - next.x, reading.y - next.y),
	}
}
