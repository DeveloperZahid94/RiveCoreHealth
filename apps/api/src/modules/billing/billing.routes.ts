import { type Request, Router } from 'express';
import {
  appointmentsReportSchema, branchesReportSchema, patientsReportSchema, trendsReportSchema, billingOptionsSchema, billingTodaySchema, collectionsReportSchema, controlledReportSchema, creditInputSchema, expiryReportSchema, movementReportSchema, pharmacyReportSchema, purchasesReportSchema, stockReportSchema, expenseInputSchema, expensesSchema, invoiceCreateSchema, invoicePageSchema, invoiceSavedSchema, invoiceSchema,
  invoiceSearchSchema, invoiceUpdateSchema, invoiceVersionSchema, outstandingReportSchema, patientBillingSchema, paymentInputSchema, periodSchema, profitReportSchema, receiptSchema, refundInputSchema,
  type ReportKind, reportExportSchema, revenueReportSchema, rxReportSchema,
} from '@rivecore/contracts';
import type { z } from 'zod';
import { idempotencyKey, idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';

const REPORTS: Record<ReportKind, z.ZodType> = { revenue: revenueReportSchema, collections: collectionsReportSchema, outstanding: outstandingReportSchema, profit: profitReportSchema, prescriptions: rxReportSchema,
  stock: stockReportSchema, expiry: expiryReportSchema, movement: movementReportSchema, purchases: purchasesReportSchema, pharmacy: pharmacyReportSchema, controlled: controlledReportSchema,
  appointments: appointmentsReportSchema, patients: patientsReportSchema, branches: branchesReportSchema, trends: trendsReportSchema };

/** Invoices, payments, corrections, expenses, financial reports. The database calculates every amount. */
export function billingRoutes(db: Database) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);

  router.get('/billing/options', async (req, res) => {
    res.json(billingOptionsSchema.parse(await run(req, (call) => call('app.billing_options_get'))));
  });
  router.get('/branches/:id/billing', async (req, res) => {
    const id = idParam(req);
    res.json(billingTodaySchema.parse(await run(req, (call) => call('app.billing_today_get', id))));
  });
  router.get('/patients/:id/billing', async (req, res) => {
    const id = idParam(req);
    res.json(patientBillingSchema.parse(await run(req, (call) => call('app.patient_billing_get', id))));
  });

  // ---- Invoices
  router.post('/encounters/:id/invoice', async (req, res) => {
    const id = idParam(req);
    res.json({ id: await run(req, (call) => call('app.invoice_draft_from_encounter', id)) }); // 200: it may have been there
  });
  router.post('/invoices', async (req, res) => {
    const key = idempotencyKey(req), input = invoiceCreateSchema.parse(req.body);
    res.status(201).json(invoiceSavedSchema.parse(await run(req, (call) => call('app.invoice_save', null, null, key, input))));
  });
  router.post('/invoices/search', async (req, res) => {
    const q = invoiceSearchSchema.parse(req.body);
    res.json(invoicePageSchema.parse(await run(req, (call) => call('app.invoice_list', q.branchId, q.view, q.text, q.before))));
  });
  router.get('/invoices/:id', async (req, res) => {
    const id = idParam(req);
    res.json(invoiceSchema.parse(await run(req, (call) => call('app.invoice_get', id))));
  });
  router.put('/invoices/:id', async (req, res) => {
    const id = idParam(req), { version, ...input } = invoiceUpdateSchema.parse(req.body);
    res.json(invoiceSavedSchema.parse(await run(req, (call) => call('app.invoice_save', id, version, null, input))));
  });
  router.post('/invoices/:id/void', async (req, res) => {
    const id = idParam(req), { version } = invoiceVersionSchema.parse(req.body);
    await run(req, (call) => call('app.invoice_void', id, version));
    res.status(204).end();
  });
  router.post('/invoices/:id/issue', async (req, res) => {
    const id = idParam(req), { version } = invoiceVersionSchema.parse(req.body);
    res.json({ number: await run(req, (call) => call('app.invoice_issue', id, version)) });
  });
  router.post('/invoices/:id/credit-notes', async (req, res) => {
    const id = idParam(req), key = idempotencyKey(req), input = creditInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.credit_note_issue', id, key, input)) });
  });

  // ---- Payments
  router.post('/payments', async (req, res) => {
    const key = idempotencyKey(req), input = paymentInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.payment_record', key, input)) });
  });
  router.get('/payments/:id', async (req, res) => {
    const id = idParam(req);
    res.json(receiptSchema.parse(await run(req, (call) => call('app.payment_get', id))));
  });
  router.post('/payments/:id/refunds', async (req, res) => {
    const id = idParam(req), key = idempotencyKey(req), input = refundInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.refund_record', id, key, input)) });
  });

  // ---- Expenses
  router.get('/branches/:id/expenses', async (req, res) => {
    const id = idParam(req), { from, to } = periodSchema.parse(req.query);
    res.json(expensesSchema.parse(await run(req, (call) => call('app.expense_list', id, from, to))));
  });
  router.post('/expenses', async (req, res) => {
    const key = idempotencyKey(req), input = expenseInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.expense_record', key, input)) });
  });
  router.post('/expenses/:id/reverse', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.expense_reverse', id));
    res.status(204).end();
  });

  // ---- Reports
  for (const [kind, fn] of [['revenue', 'app.report_revenue'], ['collections', 'app.report_collections'], ['profit', 'app.report_profit'],
    ['movement', 'app.report_movement'], ['purchases', 'app.report_purchases'], ['pharmacy', 'app.report_pharmacy'], ['controlled', 'app.report_controlled'],
    ['appointments', 'app.report_appointments'], ['patients', 'app.report_patients'], ['trends', 'app.report_trends']] as const) {
    router.get(`/reports/${kind}`, async (req, res) => {
      const { from, to, branchId } = periodSchema.parse(req.query);
      res.json(REPORTS[kind].parse(await run(req, (call) => call(fn, branchId ?? null, from, to))));
    });
  }
  router.get('/reports/branches', async (req, res) => {
    const { from, to } = periodSchema.parse(req.query);
    res.json(REPORTS.branches.parse(await run(req, (call) => call('app.report_branches', from, to))));
  });
  for (const [kind, fn] of [['outstanding', 'app.report_outstanding'], ['stock', 'app.report_stock'], ['expiry', 'app.report_expiry']] as const) {
    router.get(`/reports/${kind}`, async (req, res) => {
      const { branchId } = periodSchema.pick({ branchId: true }).parse(req.query);
      res.json(REPORTS[kind].parse(await run(req, (call) => call(fn, branchId ?? null))));
    });
  }
  // The same numbers for a file, written to the audit log (RP-6). A POST, because it leaves a trace.
  router.post('/reports/export', async (req, res) => {
    const { report, from, to, branchId } = reportExportSchema.parse(req.body);
    res.json(REPORTS[report].parse(await run(req, (call) => call('app.report_export', report, branchId ?? null, from, to))));
  });
  return router;
}
