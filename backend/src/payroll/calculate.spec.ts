import { calculatePay, PayrollError } from './calculate';

const base = {
  classes: 0,
  hours: '0',
  bonus: '0',
  advance: '0',
  deduction: '0',
};

describe('calculatePay (payroll calculation)', () => {
  it('fixed salary: base is the monthly rate, classes and hours ignored', () => {
    expect(
      calculatePay({
        ...base,
        salaryType: 'fixed',
        rate: '25000',
        classes: 30,
        hours: '80',
      }),
    ).toEqual({
      units: '1',
      base: '25000.00',
      bonus: '0.00',
      advance: '0.00',
      deduction: '0.00',
      gross: '25000.00',
      net: '25000.00',
    });
  });

  it('per class: rate × classes', () => {
    const r = calculatePay({
      ...base,
      salaryType: 'per_class',
      rate: '450',
      classes: 18,
    });
    expect(r).toMatchObject({ units: '18', base: '8100.00', net: '8100.00' });
  });

  it('per hour: rate × hours with paisa rounding half-up, no float error', () => {
    // 333.33 × 7.5 = 2499.975 → 2499.98
    expect(
      calculatePay({
        ...base,
        salaryType: 'per_hour',
        rate: '333.33',
        hours: '7.5',
      }).base,
    ).toBe('2499.98');
    // 0.1 + 0.2 style trap: 100.10 × 3 = 300.30 exactly
    expect(
      calculatePay({
        ...base,
        salaryType: 'per_hour',
        rate: '100.10',
        hours: '3',
      }).base,
    ).toBe('300.30');
  });

  it('bonus adds to gross; advance and deduction come off net', () => {
    const r = calculatePay({
      salaryType: 'fixed',
      rate: '20000',
      classes: 0,
      hours: '0',
      bonus: '1500.50',
      advance: '5000',
      deduction: '250.25',
    });
    expect(r).toMatchObject({
      gross: '21500.50',
      net: '16250.25',
      advance: '5000.00',
      deduction: '250.25',
    });
  });

  it('zero classes is a zero payslip, not an error', () => {
    expect(
      calculatePay({ ...base, salaryType: 'per_class', rate: '450' }),
    ).toMatchObject({ base: '0.00', net: '0.00' });
  });

  it('refuses a net below zero, a negative or bad input', () => {
    expect(() =>
      calculatePay({
        ...base,
        salaryType: 'per_class',
        rate: '450',
        classes: 2,
        advance: '1000',
      }),
    ).toThrow(PayrollError);
    expect(() =>
      calculatePay({ ...base, salaryType: 'fixed', rate: '0' }),
    ).toThrow(PayrollError);
    expect(() =>
      calculatePay({
        ...base,
        salaryType: 'per_class',
        rate: '450',
        classes: 2.5,
      }),
    ).toThrow(PayrollError);
    expect(() =>
      calculatePay({
        ...base,
        salaryType: 'per_hour',
        rate: '450',
        hours: '-1',
      }),
    ).toThrow(PayrollError);
    expect(() =>
      calculatePay({
        ...base,
        salaryType: 'fixed',
        rate: '1000',
        bonus: '0.001',
      }),
    ).toThrow();
  });
});
