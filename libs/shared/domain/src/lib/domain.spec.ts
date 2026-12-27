import { addDays, ageOn, allocate, bmi, formatMoney, fromMinor, fromMinutes, invoiceTotals, isCalendarDate, lineAmounts, localDay, pickBatches, rxQuantity, toCsv, toMinor, toMinutes, weekStart } from '../index';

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

describe('prescriptions', () => {
  it.each([
    ['1 tablet', 'three_daily', 7, 21], ['2 capsules', 'twice_daily', 5, 20], ['1/2 tablet', 'once_daily', 7, 4], ['1.5 tablets', 'at_night', 10, 15], ['1 tablet', 'weekly', 28, 4], ['1 tablet', 'alternate_days', 7, 4], ['1 tablet', 'single_dose', null, 1],
  ])('counts %s, %s for %s days', (dose, frequency, days, n) => expect(rxQuantity(dose, frequency, days)).toBe(n));
  it.each([['5 ml', 'three_daily', 7], ['1 tablet', 'as_needed', 7], ['1 tablet', 'once_daily', null], ['some', 'once_daily', 7], ['1-2 tablets', 'once_daily', 7], ['0 tablets', 'once_daily', 7]])(
    'does not guess for %s, %s', (dose, frequency, days) => expect(rxQuantity(dose, frequency, days)).toBeNull());
  it('works out the body mass index', () => expect([bmi(70, 175), bmi(null, 175)]).toEqual([22.9, null]));
});

describe('invoices', () => {
  const line = (quantity: string, unitPrice: string | null, discount = '0', taxRate = '0') => ({ quantity, unitPrice, discount, taxRate });
  it('rounds each step half up, as the database does', () => {
    expect(lineAmounts(line('3', '49.99', '2.5%', '17.5'), false)).toEqual({ gross: 14997, discount: 375, net: 14622, tax: 2559, total: 17181 });
    expect(lineAmounts(line('1', '100', '0', '17.5'), true)).toEqual({ gross: 10000, discount: 0, net: 8511, tax: 1489, total: 10000 });
    expect(lineAmounts(line('0.05', '0.10'), false).gross).toBe(1); // 0.5 cents
    expect(lineAmounts(line('9999.99', '99999999.99', '0', '100'), false).total).toBe(2 * 99999899990000);
  });
  it('shows nothing for what is still being typed', () => {
    for (const l of [line('', '5'), line('1', '5.'), line('1', '5', '%'), line('1', null)]) expect(lineAmounts(l, false).total).toBe(0);
  });
  it('adds up', () => expect(invoiceTotals([lineAmounts(line('1', '0.10'), false), lineAmounts(line('1', '0.20'), false)]).total).toBe('0.30'));
  it('pays the oldest first and never more than is open', () => {
    const open = [{ id: 'a', due: '30.00' }, { id: 'b', due: '-5.00' }, { id: 'c', due: '50.00' }];
    expect(allocate('45.5', open)).toEqual([{ invoiceId: 'a', amount: '30.00' }, { invoiceId: 'c', amount: '15.50' }]);
    expect(allocate('100', open)).toHaveLength(2);
    expect(allocate('0', open)).toEqual([]);
  });
});

it('writes a file that a spreadsheet reads and does not run', () => {
  expect(toCsv([['Name', 'Amount'], ['=HYPERLINK("x")', '-5.00'], ['Lopez, "Mia"', null]])).toBe('\uFEFFName,Amount\r\n"\'=HYPERLINK(""x"")",-5.00\r\n"Lopez, ""Mia""",\r\n');
  expect(toCsv([['Ann;=HYPERLINK(1)', 'a; "=1']])).toBe('\uFEFFAnn;\'=HYPERLINK(1),"a; ""\'=1"\r\n');
});

it('takes a quantity from the batches that expire first', () => {
  const b = (id: string, quantity: string, state: 'ok' | 'near' | 'expired' = 'ok') => ({ id, quantity, state }), all = [b('old', '9', 'expired'), b('a', '2.5', 'near'), b('b', '10')];
  const take = (batch: string | null, quantity: string) => pickBatches(all, batch, quantity)?.map((p) => [p.batch.id, p.quantity]);
  expect(take(null, '4')).toEqual([['a', '2.50'], ['b', '1.50']]);
  expect(take('b', '4')).toEqual([['b', '4.00']]);
  expect(take(null, '13')).toBeUndefined();
  expect(take('old', '1')).toBeUndefined();
});
