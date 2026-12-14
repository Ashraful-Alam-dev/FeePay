CREATE TYPE "public"."payroll_status" AS ENUM('draft', 'calculating', 'review', 'sending', 'completed');--> statement-breakpoint
CREATE TYPE "public"."payslip_status" AS ENUM('calculated', 'generated', 'emailed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."salary_type" AS ENUM('fixed', 'per_class', 'per_hour');--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"designation" text NOT NULL,
	"salary_type" "salary_type" NOT NULL,
	"rate" numeric(12, 2) NOT NULL,
	"user_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_email_unique" UNIQUE("email"),
	CONSTRAINT "employees_rate_positive" CHECK ("employees"."rate" > 0)
);
--> statement-breakpoint
CREATE TABLE "payroll_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"classes" integer DEFAULT 0 NOT NULL,
	"hours" numeric(6, 2) DEFAULT '0' NOT NULL,
	"bonus" numeric(12, 2) DEFAULT '0' NOT NULL,
	"advance" numeric(12, 2) DEFAULT '0' NOT NULL,
	"deduction" numeric(12, 2) DEFAULT '0' NOT NULL,
	"note" text,
	CONSTRAINT "payroll_entries_run_employee_unique" UNIQUE("run_id","employee_id"),
	CONSTRAINT "payroll_entries_not_negative" CHECK ("payroll_entries"."classes" >= 0 AND "payroll_entries"."hours" >= 0 AND "payroll_entries"."bonus" >= 0 AND "payroll_entries"."advance" >= 0 AND "payroll_entries"."deduction" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period" date NOT NULL,
	"status" "payroll_status" DEFAULT 'draft' NOT NULL,
	"total_gross" numeric(12, 2) DEFAULT '0' NOT NULL,
	"total_net" numeric(12, 2) DEFAULT '0' NOT NULL,
	"calc_job_id" uuid,
	"email_job_id" uuid,
	"send_at" timestamp with time zone,
	"created_by" uuid,
	"calculated_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_runs_period_unique" UNIQUE("period")
);
--> statement-breakpoint
CREATE TABLE "payslips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"salary_type" "salary_type" NOT NULL,
	"rate" numeric(12, 2) NOT NULL,
	"units" numeric(8, 2) NOT NULL,
	"base" numeric(12, 2) NOT NULL,
	"bonus" numeric(12, 2) NOT NULL,
	"advance" numeric(12, 2) NOT NULL,
	"deduction" numeric(12, 2) NOT NULL,
	"gross" numeric(12, 2) NOT NULL,
	"net" numeric(12, 2) NOT NULL,
	"file_id" text,
	"status" "payslip_status" DEFAULT 'calculated' NOT NULL,
	"error" text,
	"emailed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payslips_run_employee_unique" UNIQUE("run_id","employee_id"),
	CONSTRAINT "payslips_net_not_negative" CHECK ("payslips"."net" >= 0)
);
--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_calc_job_id_jobs_id_fk" FOREIGN KEY ("calc_job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_email_job_id_jobs_id_fk" FOREIGN KEY ("email_job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;