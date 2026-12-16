import { defineHandler } from "nuxt/server";
import {useServerUsers} from "#server/utils/core/useServerUsers";

export default defineHandler(async event => {
	const { getUsersHandler } = useServerUsers()

	return await getUsersHandler(event)
})
