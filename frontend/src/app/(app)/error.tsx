"use client";

import { SectionError } from "@/components/section-boundary";

/** Last fallback for any page inside the app: the sidebar stays, the page shows "Try again". */
export default function AppError({ retry }: { error: Error; retry: () => void }) {
  return <SectionError title="This page" onRetry={retry} />;
}
