ALTER TABLE "session" ADD COLUMN "device_id" text;--> statement-breakpoint
CREATE INDEX "session_device_live_idx" ON "session" USING btree ("user_id","device_id") WHERE "session"."revoked_at" IS NULL;