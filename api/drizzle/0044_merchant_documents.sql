CREATE TYPE "public"."merchant_document_kind" AS ENUM('AADHAAR', 'BANK_PASSBOOK');--> statement-breakpoint
CREATE TABLE "merchant_document" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_profile_id" uuid NOT NULL,
	"kind" "merchant_document_kind" NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "merchant_document" ADD CONSTRAINT "merchant_document_merchant_profile_id_merchant_profile_id_fk" FOREIGN KEY ("merchant_profile_id") REFERENCES "public"."merchant_profile"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_document_profile_kind_idx" ON "merchant_document" USING btree ("merchant_profile_id","kind");--> statement-breakpoint
ALTER TABLE "merchant_profile" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchant_profile" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "merchant_profile" ADD COLUMN "review_note" text;--> statement-breakpoint
ALTER TABLE "merchant_profile" ADD CONSTRAINT "merchant_profile_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Desks that already exist are grandfathered, deliberately: this migration
-- writes no `user_capability` DENY rows, so every desk trading today keeps
-- trading. Only `MerchantService.open()` denies, so only desks opened after
-- this ships are gated on their documents.
