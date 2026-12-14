"use server";

import { cookies } from "next/headers";
import { updateTag } from "next/cache";
import { api, API_URL } from "@/lib/api";
import { bdt } from "@/lib/format";
import { friendly, MSG } from "@/lib/messages";

export type PaymentState =
  | { ok: true; message: string; refund?: string | null }
  | { ok: false; message: string; retryable: boolean };

// Records a payment with the form's Idempotency-Key. Once the API has committed we
// expire this student's page and the dashboard, so the new balance shows up.
export async function recordPayment(input: {
  studentId: string;
  invoiceId: string;
  amount: string;
  method: string;
  trxId?: string;
  idempotencyKey: string;
}): Promise<PaymentState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session, retryable: false };

  let result;
  try {
    result = await api<{ invoice: { remaining: string; status: string }; refundNote: string | null }>("/payments", token, {
      method: "POST",
      headers: { "idempotency-key": input.idempotencyKey },
      body: JSON.stringify({
        invoiceId: input.invoiceId,
        amount: input.amount,
        method: input.method,
        ...(input.trxId ? { trxId: input.trxId } : {}),
      }),
    });
  } catch {
    // Network error or 5xx: we do not know if it was saved. Retrying with the same key is safe.
    return { ok: false, message: "Could not reach the server. Retry: it will not be charged twice.", retryable: true };
  }

  if (!result.ok) {
    if (result.status === 409 && result.message.startsWith("Transaction")) {
      return { ok: false, message: result.message, retryable: false }; // TrxID already used
    }
    if (result.status === 409) {
      return { ok: false, message: "This payment is still being saved. Retry in a moment.", retryable: true };
    }
    if (result.status === 401) return { ok: false, message: MSG.session, retryable: false };
    return { ok: false, message: result.message, retryable: false };
  }

  updateTag(`student:${input.studentId}`);
  updateTag("dashboard");
  return {
    ok: true,
    message: left(result.data.invoice.remaining, "Payment saved."),
    refund: result.data.refundNote ?? null,
  };
}

export type ProofState =
  | { ok: true; amount: string | null; method: "bkash" | "nagad" | "bank"; trxId: string | null }
  | { ok: false; message: string };

// Reads a bKash / Nagad / bank screenshot with the API's OCR. It only returns what it
// found so the form can fill itself in; nothing is paid until staff press "Record payment".
export async function readProof(form: FormData): Promise<ProofState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session };
  const file = form.get("proof");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a screenshot first." };
  const body = new FormData();
  body.set("proof", file);

  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/payments/read-proof`, {
      method: "POST",
      headers: { cookie: `access_token=${token}` },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(60_000), // OCR can take a few seconds
    });
  } catch {
    return { ok: false, message: "Could not reach the server. Try again." };
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) return { ok: false, message: friendly(res.status, data?.message) };
  return { ok: true, amount: data.amount, method: data.method, trxId: data.trxId };
}

/** Turns a student on or off (admin only). Inactive students get no new monthly invoices. */
export async function setStudentStatus(studentId: string, status: "active" | "inactive"): Promise<PaymentState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session, retryable: false };
  let result;
  try {
    result = await api(`/students/${studentId}/${status === "active" ? "activate" : "deactivate"}`, token, { method: "POST" });
  } catch {
    return { ok: false, message: "Could not reach the server. Try again.", retryable: true };
  }
  if (!result.ok) return { ok: false, message: result.message, retryable: false };
  updateTag(`student:${studentId}`);
  updateTag("dashboard");
  return { ok: true, message: status === "active" ? "Student is active again." : "Student is now inactive." };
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

function left(remaining: string, saved: string): string {
  return /^0+(\.0+)?$/.test(remaining) ? `${saved} The invoice is now fully paid.` : `${saved} ${bdt(remaining)} is still due on this invoice.`;
}

export type CorrectionState = { ok: true; message: string } | { ok: false; message: string };

/** Admin: give money back for a payment (D-039). The key stops a double click refunding twice. */
export async function refundPayment(input: {
  studentId: string;
  paymentId: string;
  amount: string;
  method: string;
  reason: string;
  idempotencyKey: string;
}): Promise<CorrectionState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session };
  const result = await api<{ invoice: { remaining: string } }>(`/payments/${input.paymentId}/refund`, token, {
    method: "POST",
    headers: { "idempotency-key": input.idempotencyKey },
    body: JSON.stringify({ amount: input.amount, method: input.method, reason: input.reason }),
  }).catch(() => null);
  if (!result) return { ok: false, message: "The server could not be reached. Please try again; the refund will not be applied twice." };
  if (!result.ok) return { ok: false, message: result.status === 401 ? MSG.session : result.message };
  updateTag(`student:${input.studentId}`);
  updateTag("dashboard");
  return { ok: true, message: `Refund of ${bdt(input.amount)} recorded. Invoice balance is now ${bdt(result.data.invoice.remaining)}.` };
}

/** Admin: cancel a payment entered by mistake. It stays on record, marked voided. */
export async function voidPayment(input: { studentId: string; paymentId: string; reason: string }): Promise<CorrectionState> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session };
  const result = await api<{ remaining: string }>(`/payments/${input.paymentId}/void`, token, {
    method: "POST",
    body: JSON.stringify({ reason: input.reason }),
  }).catch(() => null);
  if (!result) return { ok: false, message: "Could not reach the server. Try again." };
  if (!result.ok) return { ok: false, message: result.status === 401 ? MSG.session : result.message };
  updateTag(`student:${input.studentId}`);
  updateTag("dashboard");
  return { ok: true, message: `Payment voided. Invoice balance is now ${bdt(result.data.remaining)}.` };
}
