import { defineHandler } from "nuxt/server";
import {useServerAuth} from "#server/utils/core/useServerAuth";

export default defineHandler(async (event) => {
	const $auth = useServerAuth()

	return await $auth.requireUser(event)
})
