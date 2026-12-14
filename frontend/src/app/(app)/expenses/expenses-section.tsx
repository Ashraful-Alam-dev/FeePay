"use client";

import { useState } from "react";
import { ExpensesView } from "./expenses-view";
import { RecurringBills } from "./recurring-bills";

export function ExpensesSection({ isAdmin }: { isAdmin: boolean }) {
  const [version, setVersion] = useState(0);
  return (
    <div className="flex flex-col gap-6">
      <ExpensesView key={version} isAdmin={isAdmin} />
      {isAdmin && <RecurringBills onGenerated={() => setVersion((v) => v + 1)} />}
    </div>
  );
}
