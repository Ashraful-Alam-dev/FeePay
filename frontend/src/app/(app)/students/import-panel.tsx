"use client";

import { friendly, messageOf } from "@/lib/messages";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * 1. Ask the API for a signed upload ticket (random private public_id).
 * 2. Upload the file straight to Cloudinary; it never passes through our API.
 * 3. Tell the API the public_id; it checks size + header, saves the import, adds the job → 202.
 */
export function ImportPanel() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload() {
    if (!file) return;
    setError(null);
    if (file.size > MAX_BYTES) return setError("File too large: the limit is 5 MB");
    try {
      setStep("Signing…");
      const sign = await fetch("/api/imports/sign", { method: "POST" });
      if (!sign.ok) throw new Error(friendly(sign.status, await messageOf(sign)));
      const { uploadUrl, fields } = (await sign.json()) as { uploadUrl: string; fields: Record<string, string> };

      setStep("Uploading…");
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      // Cloudinary appends the file's extension to the signed public_id for raw files,
      // so a fixed name keeps the id predictable: <signed id>.csv
      form.append("file", file, "upload.csv");
      const up = await fetch(uploadUrl, { method: "POST", body: form });
      if (!up.ok) throw new Error("The file couldn't be uploaded. Please try again.");
      const { public_id } = (await up.json()) as { public_id: string };

      setStep("Checking…");
      const start = await fetch("/api/imports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileId: public_id }),
      });
      if (start.status !== 202) throw new Error(friendly(start.status, await messageOf(start)));
      router.push("/jobs");
    } catch (e) {
      // fetch() itself throws a TypeError when offline: show the plain offline message.
      setError(e instanceof TypeError ? friendly(null) : (e as Error).message);
    } finally {
      setStep(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import students</CardTitle>
        <CardDescription>
          CSV, max 5 MB, first line exactly: <code>student_code,name,batch,guardian_phone,fee_plan</code>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Input
          type="file"
          accept=".csv,text/csv"
          className="max-w-xs"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Button onClick={upload} disabled={!file || step !== null}>{step ?? "Upload and import"}</Button>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </CardContent>
    </Card>
  );
}
