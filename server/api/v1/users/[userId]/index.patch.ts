import { defineHandler, getRouterParams, readValidatedBody } from 'nuxt/server';
import { z } from 'zod';
import {useServerUsers} from "#server/utils/core/useServerUsers";
import type {UserInsert} from "#shared/types/db";

const routeParamsSchema = z.object({
	userId: z.coerce.string()
})

const bodySchema = z.custom<UserInsert>()

export default defineHandler(async event => {
	const { userId } = routeParamsSchema.parse(getRouterParams(event))
	const body = await readValidatedBody(event, bodySchema)
	const { editUserHandler } = useServerUsers()

	return await editUserHandler(event, userId, body)
})
