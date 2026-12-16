import { defineHandler, sendRedirect } from "nuxt/server";

export default defineHandler(async (event) => {
	await clearUserSession(event);
	return sendRedirect(event, "/signin");
});
