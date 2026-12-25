import { defineEnv, email, string } from 'void/env'

export default defineEnv({
	ACCESS_ALLOWED_EMAIL: email(),
	ACCESS_ALLOWED_SERVICE_TOKEN: string().optional(),
})
