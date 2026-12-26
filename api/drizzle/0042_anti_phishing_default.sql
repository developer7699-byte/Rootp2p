ALTER TABLE "user" ALTER COLUMN "anti_phishing_code" SET DEFAULT gen_display_id('SAFE');--> statement-breakpoint
--> Accounts that existed before the default did. One code each, from the same
--> generator, so nobody is left as the only reader with no check to make.
UPDATE "user" SET "anti_phishing_code" = gen_display_id('SAFE') WHERE "anti_phishing_code" IS NULL;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "anti_phishing_code" SET NOT NULL;
