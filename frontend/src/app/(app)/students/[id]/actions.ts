"use server";

import { cookies } from "next/headers";
import { updateTag } from "next/cache";
import { api, API_URL } from "@/lib/api";
import { friendly, MSG } from "@/lib/messages";

export type PaymentState =
  | { ok: true; message: string }
  | { ok: false; message: string; retryable: boolean };

/**
 * Records a payment through the API with the form's Idempotency-Key.
 * After the API has COMMITTED, expire this student's page and the dashboard,
 * so the re-rendered page shows the new balance (read-your-own-writes).
 */
export async function recordPayment(input: {
  studentId: string;
  invoiceId: string;
  amount: string;
  method: string;
  idempotencyKey: string;
}): Promise<PaymentState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session, retryable: false };

  let result;
  try {
    result = await api<{ invoice: { remaining: string; status: string } }>("/payments", token, {
      method: "POST",
      headers: { "idempotency-key": input.idempotencyKey },
      body: JSON.stringify({ invoiceId: input.invoiceId, amount: input.amount, method: input.method }),
    });
  } catch {
    // Network error or 5xx: we do not know if it was saved. Retrying with the SAME key is safe.
    return { ok: false, message: "Could not reach the server. Retry: it will not be charged twice.", retryable: true };
  }

  if (!result.ok) {
    if (result.status === 409) {
      return { ok: false, message: "This payment is still being saved. Retry in a moment.", retryable: true };
    }
    if (result.status === 401) return { ok: false, message: MSG.session, retryable: false };
    return { ok: false, message: result.message, retryable: false };
  }

  updateTag(`student:${input.studentId}`);
  updateTag("dashboard");
  return { ok: true, message: `Saved. Remaining on this invoice: ${result.data.invoice.remaining} BDT (${result.data.invoice.status}).` };
}

/**
 * Pay from a screenshot. The API reads TrxID + amount with OCR and records the
 * payment immediately; the TrxID can be used only once.
 */
export async function payFromProof(_prev: PaymentState | null, form: FormData): Promise<PaymentState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session, retryable: false };
  const studentId = String(form.get("studentId"));
  const body = new FormData();
  body.set("invoiceId", String(form.get("invoiceId")));
  const file = form.get("proof");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a screenshot first.", retryable: false };
  body.set("proof", file);

  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/payments/from-proof`, {
      method: "POST",
      headers: { cookie: `access_token=${token}` },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(60_000), // OCR can take a few seconds
    });
  } catch {
    return { ok: false, message: "Could not reach the server. Try again: the same transaction can't pay twice.", retryable: true };
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    return { ok: false, message: friendly(res.status, data?.message), retryable: res.status >= 500 };
  }
  updateTag(`student:${studentId}`);
  updateTag("dashboard");
  const x = data.extracted;
  return {
    ok: true,
    message: `Approved: ${x.amount} BDT via ${x.method}, TrxID ${x.trxId}. Remaining: ${data.invoice.remaining} BDT (${data.invoice.status}).`,
  };
}

/** Adds one invoice (tuition or a one-off fee) through the API, then refreshes the page caches. */
export async function addInvoice(input: {
  studentId: string;
  feeType: string;
  title: string;
  amount: string;
  dueDate: string;
}): Promise<PaymentState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session, retryable: false };
  let result;
  try {
    result = await api<{ id: string }>("/invoices", token, { method: "POST", body: JSON.stringify(input) });
  } catch {
    return { ok: false, message: "Could not reach the server. Try again.", retryable: true };
  }
  if (!result.ok) return { ok: false, message: result.message, retryable: false };
  updateTag(`student:${input.studentId}`);
  updateTag("dashboard");
  return { ok: true, message: "Invoice added." };
}
