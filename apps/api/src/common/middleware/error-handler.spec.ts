import type { Request, Response } from 'express';
import { z } from 'zod';
import { errorHandler } from './error-handler';

const run = (answered: boolean) => {
  const logged: unknown[] = [], sent: { status?: number; body?: { error: { code: string } } } = {};
  const req = { id: 'r1', answered, log: { error: (o: unknown) => logged.push(o) } } as unknown as Request;
  const res = { status: (s: number) => ((sent.status = s), res), json: (b: never) => ((sent.body = b), res) } as unknown as Response;
  const { error } = z.object({ mine: z.boolean() }).safeParse({ mine: 'Maria Lopez' });
  errorHandler(error, req, res, () => undefined);
  return { code: sent.body?.error.code, status: sent.status, logged: JSON.stringify(logged) };
};

it('tells a wrong request from a wrong answer of our own', () => {
  expect(run(false)).toMatchObject({ status: 400, code: 'invalid_input', logged: '[]' });
  const ours = run(true);
  expect(ours).toMatchObject({ status: 500, code: 'internal_error' });
  expect(ours.logged).toContain('mine: invalid_type');
  expect(ours.logged).not.toContain('Maria'); // P-1
});
