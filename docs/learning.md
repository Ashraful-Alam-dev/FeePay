# FeeFlow Lite: learning notes

One section per problem we solve, written in my own words where possible. Each section is 10–20 lines.

Template:

```
## Problem: <name> (commit CN)
**The problem:** what goes wrong in real life without this technique.
**The solution:** the technique and why it works.
**Proof:** which tests show it.
**Trade-offs:** what the fix costs.
**Remember:** one-line takeaway.
```

For every job processor, also write: (1) its side effect, (2) what makes a second run change nothing, (3) the test that proves it.

---

## Problem: money that adds up (C1)
**The problem:** JavaScript numbers are binary floats: `0.1 + 0.2 = 0.30000000000000004`. Three payments of 333.33 can sum to 999.9899999.
**The solution:** money is `numeric(12,2)` in PostgreSQL, a string at every edge ("500.50"), and a `Decimal` (decimal.js) only while doing math in `money.ts`. node-postgres already returns `numeric` as a string. CHECK constraints (`amount > 0`, `amount_paid <= amount_due + late_fee`) stop bad values even if the code has a bug.
**Proof:** `money.spec.ts`; `money-db.e2e-spec.ts` (3 × 333.33 = 999.99 in SQL and in code; negative, zero and overpaid rejected by the DB).
**Trade-offs:** every money value must go through `money.ts`; the frontend does its little math in integer paisa (BigInt).
**Remember:** money is never a JS number.
