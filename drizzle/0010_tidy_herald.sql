ALTER TABLE "medias" ADD COLUMN "upload_id" uuid;
--> statement-breakpoint
ALTER TABLE "medias" ADD CONSTRAINT "medias_upload_id_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."uploads"("id") ON DELETE set null ON UPDATE no action;
