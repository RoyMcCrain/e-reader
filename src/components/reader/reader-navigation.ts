import {
	messageFor,
	type ReaderArchive,
	type ReaderRefs,
	type ReaderSetters,
} from '#components/reader/reader-session'
import { startTiming } from '#lib/performance'
import { writeLastSession } from '#lib/reader/last-session'
import { nextLead, seekLead, visibleIndices } from '#lib/reader/layout'
import type { SwipeDirection } from '#lib/reader/motion'
import { saveZipLead } from '#lib/reader/zip-position'

const isFinishedSpread = async (urls: string[], atEnd: boolean) => {
	if (!atEnd) return false
	try {
		await Promise.all(
			urls.map((url) => {
				const image = new Image()
				image.src = url
				return image.decode()
			}),
		)
		return true
	} catch {
		return false
	}
}
const rememberZip = (
	refs: ReaderRefs,
	lead: number,
	atEnd: boolean,
	progress: number,
) => {
	const bookId = refs.bookId.current
	if (!bookId) return
	saveZipLead(bookId, lead)
	writeLastSession({
		bookId,
		name: refs.fileName.current,
		format: 'zip',
		atEnd,
		progress,
	})
}
export const updateZip = async (
	archive: ReaderArchive,
	lead: number,
	id: number,
	refs: ReaderRefs,
	setters: ReaderSetters,
	swipeDirection?: SwipeDirection,
) => {
	const request = ++refs.imageRequest.current
	const columns = refs.columns.current
	const count = refs.firstPageSingle.current && lead === 0 ? 1 : columns
	const indices = visibleIndices(lead, archive.names.length, count)
	const urls = await Promise.all(indices.map((index) => archive.getUrl(index)))
	const atEnd = lead + indices.length >= archive.names.length
	const finished = await isFinishedSpread(urls, atEnd)
	if (
		refs.generation.current !== id ||
		refs.imageRequest.current !== request ||
		refs.session.current?.kind !== 'zip'
	)
		return
	const progress = Math.round(
		((lead + indices.length) / archive.names.length) * 100,
	)
	refs.lead.current = lead
	rememberZip(refs, lead, finished, progress)
	refs.swipe.current = swipeDirection ?? null
	setters.setError('')
	setters.setIndices(indices)
	setters.setUrls(urls)
	setters.setProgress(progress)
	setters.setAtStart(lead === 0)
	setters.setAtEnd(atEnd)
	return { atEnd: finished }
}
export const scheduleZipUpdate = (refs: ReaderRefs, setters: ReaderSetters) => {
	const id = refs.generation.current
	refs.queue.current = refs.queue.current
		.then(async () => {
			if (!refs.active.current || refs.generation.current !== id) return
			const current = refs.session.current
			if (current?.kind !== 'zip') return
			await updateZip(current.archive, refs.lead.current, id, refs, setters)
		})
		.catch((cause) => {
			if (refs.generation.current === id) setters.setError(messageFor(cause))
		})
}

export const scheduleSeek = (
	fraction: number,
	refs: ReaderRefs,
	setters: ReaderSetters,
) => {
	const id = refs.generation.current
	refs.queue.current = refs.queue.current
		.then(async () => {
			if (!refs.active.current || refs.generation.current !== id) return
			const current = refs.session.current
			if (!current) return
			if (current.kind === 'epub') {
				await current.epub.goToFraction(fraction)
				return
			}
			const lead = seekLead(
				current.archive.names.length,
				refs.columns.current,
				refs.firstPageSingle.current,
				fraction,
			)
			if (lead === refs.lead.current) return
			refs.animation.current?.cancel()
			refs.animation.current = null
			const result = await updateZip(current.archive, lead, id, refs, setters)
			if (result) refs.statusReporter.current?.report(result.atEnd)
		})
		.catch((cause) => {
			if (refs.generation.current === id) setters.setError(messageFor(cause))
		})
}

export const scheduleTurn = (
	next: boolean,
	swipeDirection: SwipeDirection | undefined,
	refs: ReaderRefs,
	setters: ReaderSetters,
) => {
	const id = refs.generation.current
	const done = startTiming('reader.turn.zip')
	refs.queue.current = refs.queue.current
		.then(async () => {
			if (!refs.active.current || refs.generation.current !== id) return
			const current = refs.session.current
			if (!current) return
			if (current.kind === 'epub') {
				await (next ? current.epub.next() : current.epub.prev())
				return
			}
			const currentLead = refs.lead.current
			const cover =
				refs.firstPageSingle.current &&
				refs.columns.current === 2 &&
				currentLead === 0
			const step = cover ? 1 : refs.columns.current
			const minimumPreviousLead =
				!next &&
				refs.firstPageSingle.current &&
				refs.columns.current === 2 &&
				currentLead > 1
					? 1
					: 0
			const lead = next
				? nextLead(currentLead, current.archive.names.length, step)
				: Math.max(minimumPreviousLead, currentLead - step)
			if (lead === refs.lead.current) return
			refs.animation.current?.cancel()
			refs.animation.current = null
			const result = await updateZip(
				current.archive,
				lead,
				id,
				refs,
				setters,
				swipeDirection,
			)
			if (result) {
				done()
				refs.statusReporter.current?.report(result.atEnd)
			}
		})
		.catch((cause) => {
			if (refs.generation.current === id) setters.setError(messageFor(cause))
		})
}
