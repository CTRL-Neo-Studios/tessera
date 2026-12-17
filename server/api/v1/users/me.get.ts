export default defineEventHandler(async (event) => {
	const { user } = await requireUserSession(event)
	const { adminUserIds } = useRuntimeConfig(event).isometry
	setResponseHeader(event, 'Cache-Control', 'private, no-store')
	return {
		id: user.id,
		name: user.name,
		email: user.email,
		operator: adminUserIds.includes(user.id),
	}
})
