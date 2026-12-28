import type { PublicBranch } from '@rivecore/contracts';
import { hoursOf, openNow } from './portal-text';

const week = (days: number[], ...times: [string, string][]) => days.flatMap((weekday) => times.map(([from, to]) => ({ weekday, from, to })));
const branch = (o: Partial<PublicBranch> = {}): PublicBranch => ({ id: '1', name: 'Main', address: null, phone: null, timezone: 'Asia/Karachi', bookable: true, holidays: [], hours: [...week([1, 2, 3, 4], ['09:00', '13:00'], ['14:00', '18:00']), ...week([5], ['09:00', '12:00'])], ...o });

it('puts neighbouring days with the same hours in one line', () => {
  expect(hoursOf(branch()).map((l) => [l.from, l.to, l.hours.length])).toEqual([['app.day.monday', 'app.day.thursday', 2], ['app.day.friday', null, 1], ['app.day.saturday', 'app.day.sunday', 0]]);
});
it('says by the clock of the branch whether it is open', () => {
  const at = (utc: string, o?: Partial<PublicBranch>) => openNow(branch(o), new Date(utc)); // Karachi is five hours ahead; 28 December 2026 is a Monday
  expect(at('2026-12-28T05:00:00Z')).toEqual({ open: true, time: '13:00', day: null });
  expect(at('2026-12-28T08:00:00Z')).toEqual({ open: false, time: '14:00', day: null }); // 13:00 sharp: the break
  expect(at('2026-12-28T13:30:00Z')).toEqual({ open: false, time: '09:00', day: 'app.day.tuesday' });
  expect(at('2026-12-27T20:00:00Z')).toEqual({ open: false, time: '09:00', day: null }); // already Monday there
  expect(at('2026-12-28T05:00:00Z', { holidays: [{ day: '2026-12-28', name: 'Holiday' }] })).toEqual({ open: false, time: '09:00', day: 'app.day.tuesday' });
  expect(at('2026-12-28T05:00:00Z', { hours: [] })).toEqual({ open: false, time: null, day: null });
});
