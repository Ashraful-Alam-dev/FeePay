"use client";

import { RotateCw, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { Component, startTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MSG } from "@/lib/messages";

/**
 * Wraps one section of a page. If that section fails (API down, timeout), only it
 * shows a small "Try again" card; the sidebar and the other sections keep working.
 */
export function SectionBoundary({ title, children }: { title: string; children: ReactNode }) {
  return <Boundary title={title}>{children}</Boundary>;
}

class Boundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <SectionError title={this.props.title} onRetry={() => this.setState({ failed: false })} />;
  }
}

export function SectionError({ title, onRetry }: { title: string; onRetry: () => void }) {
  const router = useRouter();
  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-center gap-3 py-8 text-center">
        <TriangleAlert className="size-6 text-amber-500" />
        <div>
          <p className="font-medium">{title} couldn&apos;t load</p>
          <p className="text-sm text-muted-foreground">{MSG.generic}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            startTransition(() => {
              router.refresh();
              onRetry();
            })
          }
        >
          <RotateCw /> Try again
        </Button>
      </CardContent>
    </Card>
  );
}
