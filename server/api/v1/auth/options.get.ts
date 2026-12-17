export default defineEventHandler((event) => {
	const { isometry } = useRuntimeConfig(event)
	return {
		registration: isometry.allowSignUp === true,
		mail: Boolean(isometry.smtpUrl && isometry.mailFrom),
	}
})
