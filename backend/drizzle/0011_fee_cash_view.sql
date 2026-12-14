-- One source of truth for fee money that actually moved: payments in (+), refunds out (−).
-- Voided payments never count (they were entered by mistake). Every "collected" or
-- "cash received" figure sums this view, so the dashboard, reports, PDF statements and
-- staff performance always agree with each other and with invoice balances.
CREATE VIEW "fee_cash" AS
SELECT 'payment'::text AS kind, p.id AS payment_id, p.invoice_id, i.student_id, s.batch,
       p.recorded_by AS handled_by, p.method, p.amount, p.created_at AS at
FROM payments p
JOIN invoices i ON i.id = p.invoice_id
JOIN students s ON s.id = i.student_id
WHERE p.voided_at IS NULL
UNION ALL
SELECT 'refund'::text, r.payment_id, p.invoice_id, i.student_id, s.batch,
       r.created_by, r.method, -r.amount, r.created_at
FROM refunds r
JOIN payments p ON p.id = r.payment_id
JOIN invoices i ON i.id = p.invoice_id
JOIN students s ON s.id = i.student_id;
--> statement-breakpoint

-- Last line of defence behind the service checks: a refund can never take back more than
-- is left of its payment, and never touches a voided one. The payment row is locked, so
-- two refunds at the same moment are checked one after the other.
CREATE FUNCTION "refunds_within_payment"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  paid numeric(12, 2);
  voided timestamptz;
  already numeric(12, 2);
BEGIN
  SELECT amount, voided_at INTO paid, voided FROM payments WHERE id = NEW.payment_id FOR UPDATE;
  IF voided IS NOT NULL THEN
    RAISE EXCEPTION 'refund on voided payment %', NEW.payment_id USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO already FROM refunds WHERE payment_id = NEW.payment_id;
  IF already + NEW.amount > paid THEN
    RAISE EXCEPTION 'refunds (% + %) exceed payment % of %', already, NEW.amount, NEW.payment_id, paid
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "refunds_within_payment" BEFORE INSERT ON "refunds"
  FOR EACH ROW EXECUTE FUNCTION "refunds_within_payment"();
--> statement-breakpoint

-- A payment that was partly refunded cannot also be voided (that would take the money
-- back twice).
CREATE FUNCTION "no_void_after_refund"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
     AND EXISTS (SELECT 1 FROM refunds WHERE payment_id = NEW.id) THEN
    RAISE EXCEPTION 'payment % has refunds and cannot be voided', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "no_void_after_refund" BEFORE UPDATE OF "voided_at" ON "payments"
  FOR EACH ROW EXECUTE FUNCTION "no_void_after_refund"();
