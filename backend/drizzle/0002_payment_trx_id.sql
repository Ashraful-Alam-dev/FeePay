ALTER TABLE "payments" ADD COLUMN "trx_id" text;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_trx_id_unique" UNIQUE("trx_id");