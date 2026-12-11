import { ShieldAlert } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

/** What a staff user sees on an admin page (the API refuses the data anyway). */
export function AdminOnlyNotice({ what }: { what: string }) {
  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
        <ShieldAlert className="size-6 text-muted-foreground" />
        <p className="font-medium">Only an admin can see {what}.</p>
      </CardContent>
    </Card>
  );
}
