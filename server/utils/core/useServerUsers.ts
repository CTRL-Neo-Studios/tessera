import { db, schema } from "@nuxthub/db"
import {useServerAuth} from "#server/utils/core/useServerAuth";
import type { RequestEvent } from "nuxt/server";
import {eq} from "drizzle-orm";
import {userAbilities} from "#shared/abilities/userAbilities";
import type { User, UserInsert } from "#shared/types/db"
import {satisfies} from "#shared/utils/roles";

// nuxt-authorization still types its event as h3 v1 H3Event; it only reads event.context.
type AuthorizeEvent = Parameters<typeof authorize>[0]

export function useServerUsers() {
	const $auth = useServerAuth()

	async function getDbUserFromId(userId?: string): Promise<User | undefined> {
		if (!userId) return;
		return await db.query.user.findFirst({
			where: eq(schema.user.id, userId)
		})
	}

	async function getUsersHandler(event: RequestEvent): Promise<User[]> {
		await authorize(event as AuthorizeEvent, userAbilities().listUsers)

		return await db.query.user.findMany()
	}

	async function getUserHandler(event: RequestEvent, targetUserId: string): Promise<User | undefined> {
		await authorize(event as AuthorizeEvent, userAbilities().getUser)

		const targetUser = await getDbUserFromId(targetUserId)
		if (!targetUser) return undefined

		const requestingUser = await $auth.getUser(event)
		if (requestingUser && (satisfies(requestingUser, { minRole: 'admin' }) || requestingUser.id === targetUserId)) {
			return targetUser
		}

		const { email, banned, banReason, banExpires, emailVerified, ...publicFields } = targetUser
		return publicFields as User
	}

	async function editUserHandler(event: RequestEvent, targetUserId: string, values: UserInsert): Promise<User | undefined> {
		await authorize(event as AuthorizeEvent, userAbilities().editUser, await getDbUserFromId(targetUserId))

		const user = await $auth.requireUser(event)
		const { id, createdAt, updatedAt, role, banned, banReason, banExpires, emailVerified, ...safeValues } = values

		const [updatedUser] = await db.update(schema.user)
			.set({
				...safeValues,
				...(satisfies(user, { minRole: 'admin' }) ? {
					role,
					banned,
					banReason,
					banExpires
				} : {})
			})
			.where(eq(schema.user.id, targetUserId))
			.returning()

		return updatedUser
	}

	async function deleteUserHandler(event: RequestEvent, targetUserId: string): Promise<User | undefined> {
		await authorize(event as AuthorizeEvent, userAbilities().deleteUser, await getDbUserFromId(targetUserId))

		const [deletedUser] = await db.delete(schema.user)
			.where(eq(schema.user.id, targetUserId))
			.returning()

		return deletedUser
	}

	async function promoteUserHandler(event: RequestEvent, targetUserId: string): Promise<User | undefined> {
		await authorize(event as AuthorizeEvent, userAbilities().promoteUser, await getDbUserFromId(targetUserId))

		const [user] = await db.update(schema.user)
			.set({
				role: 'moderator'
			})
			.where(eq(schema.user.id, targetUserId))
			.returning()

		return user
	}

	async function demoteUserHandler(event: RequestEvent, targetUserId: string): Promise<User | undefined> {
		await authorize(event as AuthorizeEvent, userAbilities().demoteUser, await getDbUserFromId(targetUserId))

		const [user] = await db.update(schema.user)
			.set({
				role: 'user'
			})
			.where(eq(schema.user.id, targetUserId))
			.returning()

		return user
	}

	async function banUserHandler(event: RequestEvent, targetUserId: string, banReason?: string, banExpires?: Date): Promise<User | undefined> {
		await authorize(event as AuthorizeEvent, userAbilities().banUser, await getDbUserFromId(targetUserId))

		const [user] = await db.update(schema.user)
			.set({
				banned: true,
				banReason,
				banExpires
			})
			.where(eq(schema.user.id, targetUserId))
			.returning()

		return user
	}

	async function unbanUserHandler(event: RequestEvent, targetUserId: string): Promise<User | undefined> {
		await authorize(event as AuthorizeEvent, userAbilities().unbanUser, await getDbUserFromId(targetUserId))


		const [user] = await db.update(schema.user)
			.set({
				banned: false,
				banReason: null,
				banExpires: null
			})
			.where(eq(schema.user.id, targetUserId))
			.returning()

		return user
	}

	return {
		getDbUserFromId,
		getUsersHandler,
		getUserHandler,
		editUserHandler,
		deleteUserHandler,
		promoteUserHandler,
		demoteUserHandler,
		banUserHandler,
		unbanUserHandler
	}
}
