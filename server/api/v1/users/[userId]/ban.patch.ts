import { defineHandler, getRouterParams, readValidatedBody } from 'nuxt/server';
import { z } from 'zod';
import {useServerUsers} from "#server/utils/core/useServerUsers";

const routeParamsSchema = z.object({
	userId: z.coerce.string()
})

const bodySchema = z.object({
	banReason: z.string().optional(),
	banExpires: z.coerce.date().optional()
})

export default defineHandler(async event => {
	const { userId } = routeParamsSchema.parse(getRouterParams(event))
	const { banReason, banExpires } = await readValidatedBody(event, bodySchema)
	const { banUserHandler } = useServerUsers()

	return await banUserHandler(event, userId, banReason, banExpires)
})
