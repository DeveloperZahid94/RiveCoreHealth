import { type Request, Router } from 'express';
import {
  expenseCategoryInputSchema, expenseCategoryUpdateSchema, expenseInputSchema, expenseOptionsSchema, expensePaymentInputSchema, expenseRepeatInputSchema, expenseRepeatSchema, expenseRepeatUpdateSchema,
  expenseReportSchema, expenseReverseSchema, expenseSchema, expenseSearchSchema, expensesSchema, fileRefSchema, payeeInputSchema, payeeUpdateSchema, periodSchema,
} from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { idempotencyKey, idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';

/** What the clinic spends: bills, payments, receipts, budgets, what repeats (docs 1.7, EX). */
export function expenseRoutes(db: Database, files: FileStore) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);
  const send = sendFile(files, tenantContext);

  router.get('/expenses/options', async (req, res) => void res.json(expenseOptionsSchema.parse(await run(req, (call) => call('app.expense_options_get')))));
  // A search can hold a name, so it is not part of the address.
  router.post('/branches/:id/expenses/search', async (req, res) => {
    const id = idParam(req), { from, to, ...filter } = expenseSearchSchema.parse(req.body);
    res.json(expensesSchema.parse(await run(req, (call) => call('app.expense_list', id, from, to, filter))));
  });
  router.get('/expenses/report', async (req, res) => {
    const { from, to, branchId } = periodSchema.parse(req.query);
    res.json(expenseReportSchema.parse(await run(req, (call) => call('app.report_expenses', branchId ?? null, from, to))));
  });
  router.post('/expenses', async (req, res) => {
    const key = idempotencyKey(req), input = expenseInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.expense_record', key, input)) });
  });
  router.get('/expenses/:id', async (req, res) => {
    const id = idParam(req);
    res.json(expenseSchema.parse(await run(req, (call) => call('app.expense_get', id))));
  });
  router.post('/expenses/:id/payments', async (req, res) => {
    const id = idParam(req), key = idempotencyKey(req), input = expensePaymentInputSchema.parse(req.body);
    await run(req, (call) => call('app.expense_pay', id, key, input));
    res.status(204).end();
  });
  router.post('/expense-payments/:id/reverse', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.expense_payment_reverse', id));
    res.status(204).end();
  });
  router.post('/expenses/:id/reverse', async (req, res) => {
    const id = idParam(req), { reason } = expenseReverseSchema.parse(req.body);
    await run(req, (call) => call('app.expense_reverse', id, reason));
    res.status(204).end();
  });

  router.post('/expenses/:id/receipts', async (req, res) => {
    const id = idParam(req), { fileId } = fileRefSchema.parse(req.body);
    if (!fileId) throw new AppError(400, 'invalid_input', 'Choose a file');
    res.status(201).json({ id: await run(req, (call) => call('app.expense_file_add', id, fileId)) });
  });
  router.get('/expense-receipts/:id', async (req, res) => {
    const id = idParam(req);
    await send(req, res, await run(req, (call) => call<StoredFile | null>('app.expense_file_get', id)));
  });
  router.delete('/expense-receipts/:id', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.expense_file_remove', id));
    res.status(204).end();
  });

  router.post('/expense-categories', async (req, res) => {
    const data = expenseCategoryInputSchema.parse(req.body);
    res.status(201).json({ code: await run(req, (call) => call('app.expense_category_save', null, null, data)) });
  });
  router.put('/expense-categories/:code', async (req, res) => {
    const { version, ...data } = expenseCategoryUpdateSchema.parse(req.body);
    await run(req, (call) => call('app.expense_category_save', req.params['code'], version, data));
    res.status(204).end();
  });
  router.post('/payees', async (req, res) => {
    const data = payeeInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.payee_save', null, null, data)) });
  });
  router.put('/payees/:id', async (req, res) => {
    const id = idParam(req), { version, ...data } = payeeUpdateSchema.parse(req.body);
    await run(req, (call) => call('app.payee_save', id, version, data));
    res.status(204).end();
  });
  router.get('/branches/:id/expense-repeats', async (req, res) => {
    const id = idParam(req);
    res.json(expenseRepeatSchema.array().parse(await run(req, (call) => call('app.expense_repeat_list', id))));
  });
  router.post('/expense-repeats', async (req, res) => {
    const data = expenseRepeatInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.expense_repeat_save', null, null, data)) });
  });
  router.put('/expense-repeats/:id', async (req, res) => {
    const id = idParam(req), { version, ...data } = expenseRepeatUpdateSchema.parse(req.body);
    await run(req, (call) => call('app.expense_repeat_save', id, version, data));
    res.status(204).end();
  });
  return router;
}
