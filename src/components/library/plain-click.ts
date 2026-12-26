type ClickState = Pick<
	MouseEvent,
	'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'
>

// A primary click without modifier keys, which the app handles as in-page navigation.
export const isPlainClick = (event: ClickState) =>
	event.button === 0 &&
	!event.defaultPrevented &&
	!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
