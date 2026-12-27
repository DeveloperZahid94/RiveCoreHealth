import { addDays, ageOn, formatMoney, fromMinor, fromMinutes, isCalendarDate, localDay, toMinor, toMinutes, weekStart } from '../index';

describe('money', () => {
  it('converts exactly, including amounts floats get wrong', () => {
    expect(toMinor('0.29')).toBe(29);
    expect(toMinor('1250.5')).toBe(125050);
    expect(toMinor('-3.07')).toBe(-307);
    expect(Object.is(toMinor('-0.00'), 0)).toBe(true);
    expect(fromMinor(toMinor('9999999999.99'))).toBe('9999999999.99');
    expect(fromMinor(-5)).toBe('-0.05');
  });
  it.each(['', '1.234', '1,000', '1e3', 'abc', '.5'])('refuses %j', (v) => expect(() => toMinor(v)).toThrow());
  it('refuses fractions of a minor unit', () => expect(() => fromMinor(1.5)).toThrow());
  it('formats with currency', () => expect(formatMoney('1250', 'USD')).toBe('$1,250.00'));
});

describe('dates', () => {
  it('counts days over months and leap years, and finds Mondays', () => {
    expect([addDays('2028-02-28', 1), addDays('2027-01-01', -1)]).toEqual(['2028-02-29', '2026-12-31']);
    expect([weekStart('2027-01-10'), weekStart('2027-01-11')]).toEqual(['2027-01-04', '2027-01-11']);
    expect([toMinutes('09:05'), fromMinutes(545)]).toEqual([545, '09:05']);
  });
  it('knows real calendar dates', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2027-02-29')).toBe(false);
    expect(isCalendarDate('27-1-1')).toBe(false);
  });
  it('uses the day at the branch, not the UTC day', () => {
    const at = new Date('2027-01-14T21:30:00Z');
    expect(localDay(at, 'Asia/Karachi')).toBe('2027-01-15');
    expect(localDay(at, 'America/New_York')).toBe('2027-01-14');
  });
  it('gives months for infants and changes on the birthday', () => {
    expect(ageOn('2026-06-10', '2027-01-09')).toEqual({ value: 6, unit: 'months' });
    expect(ageOn('2026-06-10', '2027-01-10')).toEqual({ value: 7, unit: 'months' });
    expect(ageOn('1990-05-20', '2027-05-19')).toEqual({ value: 36, unit: 'years' });
    expect(ageOn('1990-05-20', '2027-05-20')).toEqual({ value: 37, unit: 'years' });
    expect(() => ageOn('2027-05-20', '2027-05-19')).toThrow();
  });
});
