CREATE TYPE "public"."security_method" AS ENUM('EMAIL_OTP', 'TOTP', 'PASSCODE');--> statement-breakpoint
ALTER TYPE "public"."otp_purpose" ADD VALUE 'SECURITY_CHANGE';--> statement-breakpoint
ALTER TYPE "public"."otp_purpose" ADD VALUE 'ACTION_2FA';--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "security_method" "security_method";--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "passcode_hash" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "passcode_failed_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "passcode_locked_until" timestamp with time zone;--> statement-breakpoint
UPDATE "user" SET "security_method" = 'TOTP' WHERE "mfa_enrolled_at" IS NOT NULL AND "security_method" IS NULL;
