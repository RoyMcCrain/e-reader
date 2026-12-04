import { followDeviceTilt, screenTilt } from '#lib/library/cover-tilt'
import type { DeviceTilt } from '#lib/library/cover-tilt'

// Publishes the phone's tilt as CSS variables on <html>, so every cover card
// can lean with it. One shared listener; writes are batched to one per frame.
const startDeviceTilt = () => {
	const root = document.documentElement
	let rest: DeviceTilt | undefined
	let frame: number | undefined
	let latest: DeviceTilt | undefined

	const flush = () => {
		frame = undefined
		if (!latest) return
		const next = followDeviceTilt(rest, latest)
		rest = next.rest
		root.style.setProperty('--device-tilt-x', `${next.tilt.rotateX}deg`)
		root.style.setProperty('--device-tilt-y', `${next.tilt.rotateY}deg`)
		root.style.setProperty('--device-glare-x', `${next.tilt.glareX}%`)
		root.style.setProperty('--device-glare-y', `${next.tilt.glareY}%`)
		root.dataset.deviceTilt = 'true'
	}

	const onOrientation = (event: DeviceOrientationEvent) => {
		const { beta, gamma } = event
		if (beta === null || gamma === null) return
		latest = screenTilt(beta, gamma, screen.orientation?.angle ?? 0)
		frame ??= requestAnimationFrame(flush)
	}

	window.addEventListener('deviceorientation', onOrientation)
	return () => {
		window.removeEventListener('deviceorientation', onOrientation)
		if (frame !== undefined) cancelAnimationFrame(frame)
		delete root.dataset.deviceTilt
	}
}

let holders = 0
let stop: (() => void) | undefined

// Listen only while covers are mounted and only on touch screens, so the
// reader and desktop never pay for per-frame style writes on <html>.
export const holdDeviceTilt = () => {
	if (!window.matchMedia('(hover: none) and (pointer: coarse)').matches)
		return () => {}
	holders += 1
	if (holders === 1) stop = startDeviceTilt()
	return () => {
		holders -= 1
		if (holders > 0) return
		stop?.()
		stop = undefined
	}
}
