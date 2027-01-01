import { createRemoteJWKSet, errors, jwtVerify } from 'jose'

import { currentUnixSeconds } from '#lib/timestamp.ts'

export interface AccessEnv {
	ACCESS_TEAM_DOMAIN?: string
	ACCESS_AUD?: string
	ACCESS_MCP_AUD?: string
	ACCESS_ALLOWED_EMAIL?: string
	ACCESS_ALLOWED_SERVICE_TOKEN?: string
	accessMode?: 'mcp'
}

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
const accessHeader = 'Cf-Access-Jwt-Assertion'

const getKeySet = (issuer: string) => {
	const existing = keySets.get(issuer)
	if (existing) return existing
	const keySet = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`))
	keySets.set(issuer, keySet)
	return keySet
}

const accessSettings = (env: AccessEnv) => {
	const {
		ACCESS_TEAM_DOMAIN: team,
		ACCESS_AUD: audience,
		ACCESS_ALLOWED_EMAIL: email,
		ACCESS_ALLOWED_SERVICE_TOKEN: serviceToken,
	} = env
	if (
		!team ||
		!audience ||
		!email ||
		!/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(team)
	)
		return null
	return {
		issuer: `https://${team}`,
		audience,
		email,
		serviceToken: serviceToken || undefined,
	}
}

const claimFailure = (
	payload: Awaited<ReturnType<typeof jwtVerify>>['payload'],
	maxLifetime: number,
) => {
	const now = currentUnixSeconds()
	if (typeof payload.iat !== 'number') return { reason: 'iat_invalid' }
	if (typeof payload.exp !== 'number') return { reason: 'exp_invalid' }
	if (typeof payload.sub !== 'string') return { reason: 'sub_invalid' }
	if (payload.iat > now + 60) return { reason: 'iat_future' }
	if (payload.exp <= now) return { reason: 'expired' }
	if (payload.exp - payload.iat > maxLifetime)
		return { reason: 'lifetime_exceeded', lifetime: payload.exp - payload.iat }
	return undefined
}

const verificationReason = (error: unknown) => {
	if (error instanceof errors.JWTClaimValidationFailed)
		return `claim_invalid:${error.claim}`
	if (error instanceof errors.JOSEError) return error.code
	return 'verification_failed'
}

const serviceSubject = (
	payload: Awaited<ReturnType<typeof jwtVerify>>['payload'],
	serviceToken: string | undefined,
) => {
	if (!serviceToken || payload.email !== undefined) return undefined
	// Cloudflare issues service token JWTs with an empty subject.
	if (payload.sub !== '' || payload.common_name !== serviceToken)
		return undefined
	return `service:${serviceToken}`
}

export const verifiedSubject = async (request: Request, env: AccessEnv) => {
	const settings = accessSettings(env)
	if (!settings) return { status: 503 as const }
	const token = request.headers.get(accessHeader)
	if (!token) return { status: 401 as const, reason: 'assertion_missing' }
	try {
		const { payload } = await jwtVerify(token, getKeySet(settings.issuer), {
			issuer: settings.issuer,
			audience: settings.audience,
			algorithms: ['RS256'],
		})
		// Match the MCP OAuth grant period without assuming it is the JWT lifetime.
		const invalid = claimFailure(
			payload,
			env.accessMode === 'mcp' ? 14 * 86_400 : 86_400,
		)
		if (invalid) return { status: 401 as const, ...invalid }
		const expiresAt = Math.floor(payload.exp as number)
		if (payload.email === settings.email)
			return { status: 200 as const, subject: payload.sub as string, expiresAt }
		const subject = serviceSubject(payload, settings.serviceToken)
		if (subject) return { status: 200 as const, subject, expiresAt }
		return { status: 403 as const }
	} catch (error) {
		return { status: 401 as const, reason: verificationReason(error) }
	}
}

export const checkAccess = async (request: Request, env: AccessEnv) =>
	(await verifiedSubject(request, env)).status
