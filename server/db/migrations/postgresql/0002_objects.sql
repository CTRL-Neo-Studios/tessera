CREATE TABLE "object" (
	"bucketId" uuid NOT NULL,
	"key" text NOT NULL,
	"revisionId" uuid NOT NULL,
	CONSTRAINT "object_bucketId_key_pk" PRIMARY KEY("bucketId","key"),
	CONSTRAINT "object_revisionId_unique" UNIQUE("revisionId")
);
--> statement-breakpoint
CREATE TABLE "object_revision" (
	"id" uuid PRIMARY KEY NOT NULL,
	"bucketId" uuid NOT NULL,
	"key" text NOT NULL,
	"size" bigint NOT NULL,
	"etag" text NOT NULL,
	"checksum" text NOT NULL,
	"contentType" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"retiredAt" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "storage_cleanup" (
	"id" uuid PRIMARY KEY NOT NULL,
	"bucketId" uuid NOT NULL,
	"upstreamId" text,
	"initiating" boolean NOT NULL,
	"runAfter" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "upload" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bucketId" uuid NOT NULL,
	"key" text NOT NULL,
	"actorId" text NOT NULL,
	"baseRevisionId" uuid,
	"baseSize" bigint NOT NULL,
	"size" bigint NOT NULL,
	"reservedBytes" bigint NOT NULL,
	"contentType" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"upstreamId" text,
	"initiating" boolean DEFAULT false NOT NULL,
	"busy" boolean DEFAULT true NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	CONSTRAINT "one_writer_per_key" UNIQUE("bucketId","key"),
	CONSTRAINT "valid_reservation" CHECK ("upload"."size" >= 0 and "upload"."reservedBytes" = greatest(0, "upload"."size" - "upload"."baseSize"))
);
--> statement-breakpoint
CREATE TABLE "upload_part" (
	"uploadId" uuid NOT NULL,
	"partNumber" integer NOT NULL,
	"size" bigint NOT NULL,
	"etag" text,
	"checksum" text,
	"pendingUntil" timestamp with time zone,
	CONSTRAINT "upload_part_uploadId_partNumber_pk" PRIMARY KEY("uploadId","partNumber")
);
--> statement-breakpoint
ALTER TABLE "storage_instance" ADD COLUMN "instanceId" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "storage_instance" ADD COLUMN "parentIdentity" text;--> statement-breakpoint
ALTER TABLE "object" ADD CONSTRAINT "object_bucketId_bucket_id_fk" FOREIGN KEY ("bucketId") REFERENCES "public"."bucket"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object" ADD CONSTRAINT "object_revisionId_object_revision_id_fk" FOREIGN KEY ("revisionId") REFERENCES "public"."object_revision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload" ADD CONSTRAINT "upload_bucketId_bucket_id_fk" FOREIGN KEY ("bucketId") REFERENCES "public"."bucket"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload" ADD CONSTRAINT "upload_actorId_user_id_fk" FOREIGN KEY ("actorId") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_part" ADD CONSTRAINT "upload_part_uploadId_upload_id_fk" FOREIGN KEY ("uploadId") REFERENCES "public"."upload"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "storage_cleanup_due_idx" ON "storage_cleanup" USING btree ("runAfter");--> statement-breakpoint
CREATE INDEX "upload_expiry_idx" ON "upload" USING btree ("expiresAt");