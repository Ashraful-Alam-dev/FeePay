CREATE INDEX "ledger_entries_student_idx" ON "ledger_entries" USING btree ("student_id","created_at");--> statement-breakpoint
CREATE INDEX "students_name_search_idx" ON "students" USING btree (lower("name") text_pattern_ops);--> statement-breakpoint
CREATE INDEX "students_code_search_idx" ON "students" USING btree (lower("student_code") text_pattern_ops);--> statement-breakpoint
CREATE INDEX "students_batch_name_idx" ON "students" USING btree ("batch","name","id");