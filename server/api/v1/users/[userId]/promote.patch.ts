import { defineHandler, getRouterParams } from 'nuxt/server';
import { z } from 'zod';
import {useServerUsers} from "#server/utils/core/useServerUsers";

const routeParamsSchema = z.object({
	userId: z.coerce.string()
})

export default defineHandler(async event => {
	const { userId } = routeParamsSchema.parse(getRouterParams(event))
	const { promoteUserHandler } = useServerUsers()

	return await promoteUserHandler(event, userId)
})
