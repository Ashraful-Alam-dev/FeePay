CREATE TYPE "public"."fee_type" AS ENUM('tuition', 'admission', 'exam', 'transport', 'other');--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_student_period_unique";--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "fee_type" "fee_type" DEFAULT 'tuition' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "title" text;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_student_period_tuition_unique" ON "invoices" USING btree ("student_id","period") WHERE "invoices"."fee_type" = 'tuition';