ALTER TABLE "user" ADD COLUMN "referral_code" text DEFAULT gen_display_id('REF') NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "referred_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_referral_code_unique" UNIQUE("referral_code");