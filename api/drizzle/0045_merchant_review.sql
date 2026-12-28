CREATE TABLE "merchant_review" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"merchant_user_id" uuid NOT NULL,
	"rater_user_id" uuid NOT NULL,
	"rating" integer NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_review_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "merchant_review_rating_range" CHECK ("rating" BETWEEN 1 AND 5)
);--> statement-breakpoint
ALTER TABLE "merchant_review" ADD CONSTRAINT "merchant_review_order_id_p2p_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."p2p_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_review" ADD CONSTRAINT "merchant_review_merchant_user_id_user_id_fk" FOREIGN KEY ("merchant_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_review" ADD CONSTRAINT "merchant_review_rater_user_id_user_id_fk" FOREIGN KEY ("rater_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;
