import Decimal from 'decimal.js';

/**
 * All money math goes through this file.
 *
 * Why: JavaScript numbers are binary floats, so 0.1 + 0.2 = 0.30000000000000004.
 * node-postgres returns numeric(12,2) as a string ("2000.00") for the same reason.
 * We keep money as a string at the edges and as a Decimal while doing math.
 */
export type Money = Decimal;

const MONEY_PATTERN = /^-?\d{1,10}(\.\d{1,2})?$/; // fits numeric(12,2)

/** Parse a money value. Accepts "500", "500.5", "500.50" or a Decimal. Rejects floats and 3+ decimals. */
export function money(value: string | Decimal): Money {
  if (value instanceof Decimal) {
    if (value.decimalPlaces() > 2)
      throw new Error(`Too many decimals: ${value.toString()}`);
    return value;
  }
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value.trim())) {
    throw new Error(`Not a valid money amount: ${String(value)}`);
  }
  return new Decimal(value.trim());
}

/** Exact sum of many amounts. */
export function sumMoney(values: Array<string | Decimal>): Money {
  return values.reduce<Decimal>(
    (total, v) => total.plus(money(v)),
    new Decimal(0),
  );
}

/** What is still owed on an invoice: amount_due + late_fee - amount_paid. */
export function remainingBalance(invoice: {
  amountDue: string;
  lateFee: string;
  amountPaid: string;
}): Money {
  return money(invoice.amountDue)
    .plus(money(invoice.lateFee))
    .minus(money(invoice.amountPaid));
}

/** The string we send to PostgreSQL and to the API client: always 2 decimals, e.g. "1000.00". */
export function toMoneyString(value: Decimal): string {
  return value.toFixed(2);
}
