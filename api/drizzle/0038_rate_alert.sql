CREATE TYPE "public"."rate_alert_direction" AS ENUM('ABOVE', 'BELOW');--> statement-breakpoint
CREATE TABLE "rate_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"direction" "rate_alert_direction" NOT NULL,
	"target_inr" numeric(20, 2) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"triggered_at" timestamp with time zone,
	"triggered_rate_inr" numeric(20, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_alert_target_positive" CHECK ("rate_alert"."target_inr" > 0)
);
--> statement-breakpoint
ALTER TABLE "rate_alert" ADD CONSTRAINT "rate_alert_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rate_alert_active_idx" ON "rate_alert" USING btree ("active");