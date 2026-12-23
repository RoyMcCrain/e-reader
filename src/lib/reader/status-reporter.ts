import { sendStatusWrite } from '#lib/library/reading-status'

export const createStatusReporter = (bookId: string) => {
	let started = false
	let finished = false
	return {
		report: (atEnd: boolean) => {
			if (finished) return
			if (atEnd) {
				finished = true
				started = true
				sendStatusWrite(bookId, 'finished')
				return
			}
			if (started) return
			started = true
			sendStatusWrite(bookId, 'start')
		},
	}
}
