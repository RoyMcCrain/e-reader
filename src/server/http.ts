export const reply = (
	body: unknown,
	status = 200,
	extraHeaders: Record<string, string> = {},
) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			'Cache-Control': 'private, no-store',
			'X-Content-Type-Options': 'nosniff',
			'Content-Type': 'application/json; charset=utf-8',
			...extraHeaders,
		},
	})

export const validBookId = (value: string) => /^[a-f0-9]{64}$/u.test(value)

export const sameOrigin = (request: Request) =>
	request.headers.get('Origin') === new URL(request.url).origin

export const isJsonRequest = (request: Request) =>
	request.headers
		.get('Content-Type')
		?.split(';', 1)[0]
		?.trim()
		.toLowerCase() === 'application/json'

export const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)

// null: the request has no body. undefined: the body exceeded `limit` bytes.
export const readCappedBody = async (
	request: Request,
	limit: number,
): Promise<string | null | undefined> => {
	const reader = request.body?.getReader()
	if (!reader) return null
	const chunks: Uint8Array[] = []
	let size = 0
	while (true) {
		const { done, value } = await reader.read()
		if (done) break
		size += value.byteLength
		if (size > limit) {
			await reader.cancel()
			return undefined
		}
		chunks.push(value)
	}
	const bytes = new Uint8Array(size)
	let offset = 0
	for (const chunk of chunks) {
		bytes.set(chunk, offset)
		offset += chunk.byteLength
	}
	return new TextDecoder().decode(bytes)
}

export const readJsonObject = async (
	request: Request,
	limit: number,
): Promise<Record<string, unknown> | 400 | 413> => {
	const raw = await readCappedBody(request, limit)
	if (raw === undefined) return 413
	try {
		const body: unknown = JSON.parse(raw ?? '')
		return isRecord(body) ? body : 400
	} catch {
		return 400
	}
}
