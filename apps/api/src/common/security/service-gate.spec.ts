import type { Request, Response } from 'express';
import type { Database } from '../../infrastructure/database/db';
import { ServiceGate } from './service-gate';

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const gate = (stop: object | null) => new ServiceGate({ system: async () => stop } as unknown as Database);
const enter = async (g: ServiceGate, who: 'staff' | 'patients') => {
  const next = vi.fn();
  try {
    await g.for(who)({} as Request, { setHeader: vi.fn() } as unknown as Response, next);
    return next.mock.calls.length === 1;
  } catch (e) {
    return e;
  }
};

it('lets everybody in without maintenance, and before it starts', async () => {
  expect(await enter(gate(null), 'staff')).toBe(true);
  const soon = gate({ message: 'New version', startsAt: at(10), until: null, patients: true });
  expect(await enter(soon, 'staff')).toBe(true);
  expect(await soon.notice()).toMatchObject({ message: 'New version' });
});

it('stops the clinics, patients only when chosen, and tells patients nothing of the reason', async () => {
  const stop = { message: 'New version', startsAt: at(-1), until: null, patients: false };
  expect(await enter(gate(stop), 'staff')).toMatchObject({ status: 503, message: 'New version' });
  expect(await enter(gate(stop), 'patients')).toBe(true);
  expect(await enter(gate({ ...stop, patients: true }), 'patients')).toMatchObject({ status: 503, message: expect.not.stringContaining('New version') });
});
