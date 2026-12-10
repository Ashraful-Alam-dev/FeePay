import { money, remainingBalance, sumMoney, toMoneyString } from './money';

describe('money', () => {
  it('shows why floats are wrong for money', () => {
    expect(0.1 + 0.2).not.toBe(0.3); // 0.30000000000000004
    expect(toMoneyString(sumMoney(['0.10', '0.20']))).toBe('0.30');
  });

  it('adds three partial payments of 333.33 exactly', () => {
    const paid = sumMoney(['333.33', '333.33', '333.33']);
    expect(toMoneyString(paid)).toBe('999.99');
  });

  it('computes the remaining balance with a late fee exactly', () => {
    const left = remainingBalance({
      amountDue: '2000.00',
      lateFee: '200.00',
      amountPaid: toMoneyString(sumMoney(['700.10', '650.45', '449.45'])),
    });
    expect(toMoneyString(left)).toBe('400.00');
  });

  it('pays an invoice to exactly zero after many small payments', () => {
    const tenCents = Array.from({ length: 10 }, () => '0.10');
    const left = remainingBalance({
      amountDue: '1.00',
      lateFee: '0',
      amountPaid: toMoneyString(sumMoney(tenCents)),
    });
    expect(left.isZero()).toBe(true);
  });

  it.each(['abc', '', '1.234', '1e3', '12345678901.00'])(
    'rejects %p',
    (bad) => {
      expect(() => money(bad)).toThrow();
    },
  );

  it('formats with 2 decimals for the database', () => {
    expect(toMoneyString(money('500'))).toBe('500.00');
    expect(toMoneyString(money('500.5'))).toBe('500.50');
  });
});
