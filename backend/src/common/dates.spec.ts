import { dhakaMonthStart, dhakaToday } from './dates';

describe('Dhaka dates', () => {
  it('19:30 UTC on Dec 9 is already Dec 10 in Dhaka', () => {
    const instant = new Date('2026-12-09T19:30:00Z');
    expect(instant.toISOString().slice(0, 10)).toBe('2026-12-09'); // the UTC trap
    expect(dhakaToday(instant)).toBe('2026-12-10');
  });

  it('17:59 UTC is still the same day in Dhaka', () => {
    expect(dhakaToday(new Date('2026-12-09T17:59:59Z'))).toBe('2026-12-09');
  });

  it('the month changes at Dhaka midnight, not UTC midnight', () => {
    const instant = new Date('2026-11-30T18:30:00Z'); // 00:30 on Dec 1 in Dhaka
    expect(dhakaMonthStart(instant)).toBe('2026-12-01');
  });
});
