import Decimal from 'decimal.js';
import { money, toMoneyString } from '../money/money';

export type SalaryType = 'fixed' | 'per_class' | 'per_hour';

export interface PayInput {
  salaryType: SalaryType;
  rate: string; // monthly salary, or per class / per hour
  classes: number;
  hours: string; // "12.5"
  bonus: string;
  advance: string;
  deduction: string;
}

export interface PayResult {
  units: string; // "1", "18", "42.50"
  base: string;
  bonus: string;
  advance: string;
  deduction: string;
  gross: string; // base + bonus
  net: string; // gross − advance − deduction
}

export class PayrollError extends Error {}

/**
 * One payslip's numbers (D-038). Pure: no DB, no clock, so it is tested on its own.
 *   fixed      base = rate                (units 1)
 *   per_class  base = rate × classes
 *   per_hour   base = rate × hours, rounded half-up to the paisa
 *   gross = base + bonus;  net = gross − advance − deduction (never below 0)
 * Decimal math throughout: money never becomes a JS float.
 */
export function calculatePay(i: PayInput): PayResult {
  const rate = money(i.rate);
  if (rate.lte(0)) throw new PayrollError('The rate must be more than 0');
  if (!Number.isInteger(i.classes) || i.classes < 0)
    throw new PayrollError('Classes must be a whole number, 0 or more');
  const hours = new Decimal(i.hours);
  if (hours.isNegative() || hours.decimalPlaces() > 2)
    throw new PayrollError('Hours must be 0 or more, at most 2 decimals');

  const units =
    i.salaryType === 'fixed'
      ? new Decimal(1)
      : i.salaryType === 'per_class'
        ? new Decimal(i.classes)
        : hours;
  const base = rate.times(units).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const bonus = money(i.bonus);
  const advance = money(i.advance);
  const deduction = money(i.deduction);
  if ([bonus, advance, deduction].some((d) => d.isNegative()))
    throw new PayrollError('Bonus, advance and deduction cannot be negative');

  const gross = base.plus(bonus);
  const net = gross.minus(advance).minus(deduction);
  if (net.isNegative())
    throw new PayrollError(
      `Advance and deductions (${toMoneyString(advance.plus(deduction))}) are more than the pay (${toMoneyString(gross)})`,
    );
  return {
    units: units.toFixed(2).replace(/\.00$/, ''),
    base: toMoneyString(base),
    bonus: toMoneyString(bonus),
    advance: toMoneyString(advance),
    deduction: toMoneyString(deduction),
    gross: toMoneyString(gross),
    net: toMoneyString(net),
  };
}
