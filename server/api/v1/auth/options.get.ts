import { defineEventHandler, useRuntimeConfig } from 'nuxt/server'

export default defineEventHandler(() => {
	const { isometry } = useRuntimeConfig()
	return {
		registration: isometry.allowSignUp === true,
		mail: Boolean(isometry.smtpHost && isometry.mailFrom),
	}
})
