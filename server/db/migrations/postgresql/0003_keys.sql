-- NuxtHub executes statements separately. Never expose credentials without their revocation triggers.
DO '
BEGIN
CREATE TABLE "access_key" (
	"id" text PRIMARY KEY NOT NULL,
	"bucketId" uuid NOT NULL,
	"actorId" text NOT NULL,
	"label" text NOT NULL,
	"encryptedSecret" text NOT NULL,
	"operations" text[] NOT NULL,
	"prefix" text NOT NULL,
	"expiresAt" timestamp with time zone,
	"lastUsedAt" timestamp with time zone,
	"revokedAt" timestamp with time zone,
	"reason" text,
	CONSTRAINT "valid_operations" CHECK (cardinality("operations") > 0 and "operations" <@ array[''list'',''read'',''write'',''delete'']),
	CONSTRAINT "valid_revocation" CHECK (("revokedAt" is null) = ("reason" is null)),
	CONSTRAINT "access_key_bucketId_bucket_id_fk" FOREIGN KEY ("bucketId") REFERENCES "public"."bucket"("id") ON DELETE cascade
);
CREATE INDEX "access_key_bucket_idx" ON "access_key" USING btree ("bucketId");
CREATE INDEX "access_key_actor_idx" ON "access_key" USING btree ("actorId");
ALTER TABLE "upload" DROP CONSTRAINT "upload_actorId_user_id_fk";
ALTER TABLE "upload" ADD COLUMN "accessKeyId" text CONSTRAINT "upload_accessKeyId_access_key_id_fk" REFERENCES "public"."access_key"("id");
ALTER TABLE "upload_part" ADD COLUMN "checksums" jsonb DEFAULT ''{}''::jsonb NOT NULL;

-- Run before cascading membership deletes, including when Isometry bypasses the console.
CREATE FUNCTION revoke_account_keys() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE cause text;
BEGIN
	IF TG_OP = ''DELETE'' THEN
		cause := ''Account deleted'';
	ELSIF NEW."banned" AND (NEW."banExpires" IS NULL OR NEW."banExpires" > (clock_timestamp() AT TIME ZONE ''UTC'')) THEN
		cause := ''Account suspended'';
	ELSIF NOT NEW."emailVerified" THEN
		cause := ''Account no longer verified'';
	ELSE
		RETURN NEW;
	END IF;
	UPDATE "access_key" SET "revokedAt" = clock_timestamp(), "reason" = cause
	WHERE "actorId" = OLD."id" AND "revokedAt" IS NULL;
	IF TG_OP = ''DELETE'' THEN RETURN OLD; END IF;
	RETURN NEW;
END;
$fn$;
CREATE TRIGGER revoke_account_keys BEFORE DELETE OR UPDATE OF "banned", "banExpires", "emailVerified" ON "user"
FOR EACH ROW EXECUTE FUNCTION revoke_account_keys();

CREATE FUNCTION revoke_member_keys() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE owner_id text;
        new_role text;
BEGIN
	-- A cascading user delete already invalidated every key. Do not invert the bucket/user lock order.
	IF NOT EXISTS (SELECT FROM "user" WHERE "id" = OLD."userId") THEN RETURN NULL; END IF;
	SELECT "ownerId" INTO owner_id FROM "bucket" WHERE "id" = OLD."bucketId" FOR SHARE;
	IF NOT FOUND OR owner_id = OLD."userId" THEN RETURN NULL; END IF;
	IF TG_OP = ''UPDATE'' AND NEW."bucketId" = OLD."bucketId" AND NEW."userId" = OLD."userId" THEN
		new_role := NEW."role";
	END IF;
	UPDATE "access_key" SET "revokedAt" = clock_timestamp(),
		"reason" = CASE WHEN new_role IS NULL THEN ''Membership removed'' ELSE ''Membership downgraded'' END
	WHERE "bucketId" = OLD."bucketId" AND "actorId" = OLD."userId" AND "revokedAt" IS NULL
	AND (new_role IS NULL OR (new_role <> ''manager'' AND ''delete'' = ANY("operations"))
		OR (new_role = ''viewer'' AND ''write'' = ANY("operations")));
	RETURN NULL;
END;
$fn$;
CREATE TRIGGER revoke_member_keys AFTER DELETE OR UPDATE OF "role", "userId", "bucketId" ON "bucket_member"
FOR EACH ROW EXECUTE FUNCTION revoke_member_keys();

CREATE FUNCTION revoke_owner_keys() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	UPDATE "access_key" SET "revokedAt" = clock_timestamp(), "reason" = ''Ownership transferred''
	WHERE "bucketId" = OLD."id" AND "actorId" = OLD."ownerId" AND "revokedAt" IS NULL;
	RETURN NULL;
END;
$fn$;
CREATE TRIGGER revoke_owner_keys AFTER UPDATE OF "ownerId" ON "bucket"
FOR EACH ROW WHEN (OLD."ownerId" <> NEW."ownerId") EXECUTE FUNCTION revoke_owner_keys();
END';
