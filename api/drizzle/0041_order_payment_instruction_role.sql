CREATE TYPE "public"."payment_instruction_role" AS ENUM('PAYEE', 'PAYER');--> statement-breakpoint
ALTER TABLE "order_payment_instruction" DROP CONSTRAINT "order_payment_instruction_order_id_unique";--> statement-breakpoint
ALTER TABLE "order_payment_instruction" ADD COLUMN "role" "payment_instruction_role" DEFAULT 'PAYEE' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "order_payment_instruction_order_role_idx" ON "order_payment_instruction" USING btree ("order_id","role");