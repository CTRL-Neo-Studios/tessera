-- Only the live database receives an activation row. Exclude its data from backups.
DO '
BEGIN
CREATE TABLE "storage_activation" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"database" text DEFAULT current_database() NOT NULL,
	"relation" text DEFAULT to_regclass(''public.storage_activation'')::oid::text NOT NULL,
	"lastRevision" uuid,
	"nextCleanup" timestamp with time zone,
	"nextReconcile" timestamp with time zone,
	CONSTRAINT "singleton" CHECK ("storage_activation"."id" = 1)
);

CREATE TABLE "storage_audit" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "storage_audit_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actorId" text,
	"action" text NOT NULL,
	"resource" text,
	"outcome" text NOT NULL
);

ALTER TABLE "object_revision" ADD COLUMN "partSizes" integer[];
CREATE INDEX "storage_audit_action_idx" ON "storage_audit" USING btree ("action","at");
INSERT INTO storage_activation DEFAULT VALUES;

-- Keep records with the changes they describe, including cascades from Isometry.
CREATE FUNCTION audit_storage_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
	item record;
	event text;
	target text;
BEGIN
	IF TG_OP = ''DELETE'' THEN item := OLD; ELSE item := NEW; END IF;
	CASE TG_TABLE_NAME
	WHEN ''storage_instance'' THEN
		IF NEW."parentIdentity" IS DISTINCT FROM OLD."parentIdentity" THEN
			event := CASE WHEN NEW."parentIdentity" IS NULL THEN ''storage:unbind'' ELSE ''storage:bind'' END;
		ELSIF NEW."capacityBytes" <> OLD."capacityBytes" THEN
			event := ''storage:capacity'';
		ELSE RETURN NULL;
		END IF;
		target := item.id;
	WHEN ''storage_allocation'' THEN
		IF TG_OP = ''UPDATE'' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
		event := CASE WHEN TG_OP = ''DELETE'' THEN ''allocation:remove'' ELSE ''allocation:set'' END;
		target := item."userId";
	WHEN ''isometry_user_permission'' THEN
		IF item.permission NOT IN (''buckets.create'', ''allocations.manage'') THEN RETURN NULL; END IF;
		event := CASE WHEN TG_OP = ''DELETE'' THEN ''permission:revoke'' ELSE ''permission:grant'' END;
		target := item.user_id || '' / '' || item.permission;
	WHEN ''bucket'' THEN
		target := item.id;
		IF TG_OP = ''INSERT'' THEN event := ''bucket:create'';
		ELSIF TG_OP = ''DELETE'' THEN event := ''bucket:delete'';
		ELSIF NEW."ownerId" <> OLD."ownerId" THEN
			event := ''bucket:transfer'';
			target := target || '' / '' || NEW."ownerId";
		ELSIF NEW.name <> OLD.name OR NEW."quotaBytes" <> OLD."quotaBytes" THEN event := ''bucket:update'';
		ELSE RETURN NULL;
		END IF;
	WHEN ''bucket_member'' THEN
		IF TG_OP = ''UPDATE'' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
		event := CASE WHEN TG_OP = ''DELETE'' THEN ''member:remove'' ELSE ''member:set'' END;
		target := item."bucketId" || '' / '' || item."userId" || '' / '' || item.role;
	WHEN ''access_key'' THEN
		IF TG_OP = ''INSERT'' THEN event := ''key:issue'';
		ELSIF OLD."revokedAt" IS NOT NULL OR (TG_OP = ''UPDATE'' AND NEW."revokedAt" IS NULL) THEN RETURN NULL;
		ELSE event := ''key:revoke'';
		END IF;
		target := item.id;
	WHEN ''object'' THEN
		event := CASE TG_OP WHEN ''INSERT'' THEN ''object:create'' WHEN ''UPDATE'' THEN ''object:replace'' ELSE ''object:delete'' END;
		target := item."bucketId" || '' / '' || item."revisionId";
	END CASE;
	-- A direct administrator or recovery change has no console actor. Never attribute it to the affected user.
	INSERT INTO storage_audit ("actorId", action, resource, outcome)
	VALUES (nullif(current_setting(''tessera.actor_id'', true), ''''), event, target, ''ok'');
	RETURN NULL;
END;
$fn$;
CREATE TRIGGER audit_instance AFTER UPDATE OF "capacityBytes", "parentIdentity" ON storage_instance
FOR EACH ROW EXECUTE FUNCTION audit_storage_change();
CREATE TRIGGER audit_allocation AFTER INSERT OR UPDATE OR DELETE ON storage_allocation
FOR EACH ROW EXECUTE FUNCTION audit_storage_change();
CREATE TRIGGER audit_permission AFTER INSERT OR DELETE ON isometry_user_permission
FOR EACH ROW EXECUTE FUNCTION audit_storage_change();
CREATE TRIGGER audit_bucket AFTER INSERT OR UPDATE OF name, "quotaBytes", "ownerId" OR DELETE ON bucket
FOR EACH ROW EXECUTE FUNCTION audit_storage_change();
CREATE TRIGGER audit_member AFTER INSERT OR UPDATE OR DELETE ON bucket_member
FOR EACH ROW EXECUTE FUNCTION audit_storage_change();
CREATE TRIGGER audit_key AFTER INSERT OR UPDATE OF "revokedAt" OR DELETE ON access_key
FOR EACH ROW EXECUTE FUNCTION audit_storage_change();
CREATE TRIGGER audit_object AFTER INSERT OR UPDATE OF "revisionId" OR DELETE ON "object"
FOR EACH ROW EXECUTE FUNCTION audit_storage_change();
END';