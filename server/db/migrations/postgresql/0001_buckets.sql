-- NuxtHub runs statements separately. Keep the legacy check and cutover atomic.
DO '
BEGIN
LOCK TABLE "file" IN ACCESS EXCLUSIVE MODE;
IF EXISTS (SELECT FROM "file") THEN
	RAISE EXCEPTION ''The starter file table contains data. Export or migrate its rows before provisioning buckets.'';
END IF;
DROP TABLE "file";

CREATE TABLE "bucket" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"ownerId" text NOT NULL,
	"quotaBytes" bigint NOT NULL,
	"usedBytes" bigint DEFAULT 0 NOT NULL,
	"reservedBytes" bigint DEFAULT 0 NOT NULL,
	"objectCount" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "bucket_name_unique" UNIQUE("name"),
	CONSTRAINT "valid_quota" CHECK ("bucket"."quotaBytes" between 1 and 9007199254740991),
	CONSTRAINT "valid_usage" CHECK ("bucket"."objectCount" >= 0 and "bucket"."usedBytes" >= 0 and "bucket"."reservedBytes" >= 0 and "bucket"."usedBytes" + "bucket"."reservedBytes" <= "bucket"."quotaBytes")
);
--> statement-breakpoint
CREATE TABLE "bucket_member" (
	"bucketId" uuid NOT NULL,
	"userId" text NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "bucket_member_bucketId_userId_pk" PRIMARY KEY("bucketId","userId"),
	CONSTRAINT "valid_role" CHECK ("bucket_member"."role" in (''viewer'', ''contributor'', ''manager''))
);
--> statement-breakpoint
CREATE TABLE "isometry_user_permission" (
	"user_id" text NOT NULL,
	"permission" text NOT NULL,
	CONSTRAINT "isometry_user_permission_user_id_permission_pk" PRIMARY KEY("user_id","permission")
);
--> statement-breakpoint
CREATE TABLE "storage_allocation" (
	"userId" text PRIMARY KEY NOT NULL,
	"budgetBytes" bigint NOT NULL,
	"bucketLimit" integer NOT NULL,
	CONSTRAINT "valid_allocation" CHECK ("storage_allocation"."budgetBytes" between 0 and 9007199254740991 and "storage_allocation"."bucketLimit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "storage_instance" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"capacityBytes" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "singleton" CHECK ("storage_instance"."id" = 1),
	CONSTRAINT "valid_capacity" CHECK ("storage_instance"."capacityBytes" between 0 and 9007199254740991)
);
--> statement-breakpoint
INSERT INTO "storage_instance" DEFAULT VALUES;
ALTER TABLE "bucket" ADD CONSTRAINT "bucket_ownerId_storage_allocation_userId_fk" FOREIGN KEY ("ownerId") REFERENCES "public"."storage_allocation"("userId") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bucket_member" ADD CONSTRAINT "bucket_member_bucketId_bucket_id_fk" FOREIGN KEY ("bucketId") REFERENCES "public"."bucket"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bucket_member" ADD CONSTRAINT "bucket_member_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "isometry_user_permission" ADD CONSTRAINT "isometry_user_permission_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_allocation" ADD CONSTRAINT "storage_allocation_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bucket_owner_idx" ON "bucket" USING btree ("ownerId");--> statement-breakpoint
CREATE INDEX "bucket_member_user_idx" ON "bucket_member" USING btree ("userId");
END';