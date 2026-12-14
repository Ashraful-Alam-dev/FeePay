"use server";

import { cookies } from "next/headers";
import { api } from "@/lib/api";
import { bdt } from "@/lib/format";
import { MSG } from "@/lib/messages";

export type ActionResult = { ok: true; message: string } | { ok: false; message: string };

/** Sends the guardian a (fake) SMS for everything overdue; at most once a day per student. */
export async function remindGuardian(studentId: string): Promise<ActionResult> {
  const token = (await cookies()).get("access_token")?.value;
  if (!token) return { ok: false, message: MSG.session };
  let result;
  try {
    result = await api<{ sentTo: string; balance: string }>(`/staff/reminders/${studentId}`, token, { method: "POST" });
  } catch {
    return { ok: false, message: "Could not reach the server. Try again." };
  }
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, message: `Reminder for ${bdt(result.data.balance)} queued to ${result.data.sentTo}. Track it under Reminders.` };
}
