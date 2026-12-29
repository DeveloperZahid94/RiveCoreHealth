import { type Request, Router } from 'express';
import {
  adjustmentInputSchema, beforeSchema, inventoryOptionsSchema, itemInputSchema, itemPageSchema, itemsQuerySchema, itemSearchSchema, itemStockSchema, itemUpdateSchema, locationInputSchema, locationUpdateSchema, orderCreateSchema, orderMoveSchema,
  orderPageSchema, orderSchema, ordersQuerySchema, orderUpdateSchema, receiptInputSchema, savedSchema, stockAlertsSchema, stockDocumentPageSchema, stockDocumentSchema, stockDocumentsQuerySchema, stockItemSchema, stockQuerySchema,
  stockSchema, supplierInputSchema, supplierReturnInputSchema, supplierUpdateSchema, transferInputSchema,
} from '@rivecore/contracts';
import { idempotencyKey, idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';

/** Items, places, suppliers, stock, purchase orders. Every change of stock is one transaction in the database. */
export function inventoryRoutes(db: Database) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);

  router.get('/inventory/options', async (req, res) => {
    res.json(inventoryOptionsSchema.parse(await run(req, (call) => call('app.inventory_options_get'))));
  });
  router.get('/items', async (req, res) => {
    const { text, offset } = itemsQuerySchema.parse(req.query);
    res.json(itemPageSchema.parse(await run(req, (call) => call('app.item_list', text, offset))));
  });
  router.post('/items', async (req, res) => {
    const input = itemInputSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.item_save', null, null, input))));
  });
  router.put('/items/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = itemUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.item_save', id, version, input))));
  });
  // In the body: with a patient, what is looked for says something about them (P-1).
  router.post('/items/search', async (req, res) => {
    const { locationId, text, patientId } = itemSearchSchema.parse(req.body);
    res.json(stockItemSchema.array().parse(await run(req, (call) => call('app.item_search', locationId, text, patientId))));
  });
  for (const [path, fn, create, update] of [['locations', 'app.location_save', locationInputSchema, locationUpdateSchema], ['suppliers', 'app.supplier_save', supplierInputSchema, supplierUpdateSchema]] as const) {
    router.post(`/${path}`, async (req, res) => {
      const input = create.parse(req.body);
      res.status(201).json(savedSchema.parse(await run(req, (call) => call(fn, null, null, input))));
    });
    router.put(`/${path}/:id`, async (req, res) => {
      const id = idParam(req), { version, ...input } = update.parse(req.body);
      res.json(savedSchema.parse(await run(req, (call) => call(fn, id, version, input))));
    });
  }

  // ---- On hand
  router.get('/branches/:id/stock', async (req, res) => {
    const id = idParam(req), { view, text, offset } = stockQuerySchema.parse(req.query);
    res.json(stockSchema.parse(await run(req, (call) => call('app.stock_get', id, view, text, offset))));
  });
  router.get('/branches/:id/stock/alerts', async (req, res) => {
    const id = idParam(req);
    res.json(stockAlertsSchema.parse(await run(req, (call) => call('app.stock_alerts_get', id))));
  });
  router.get('/branches/:id/stock/:item', async (req, res) => {
    const id = idParam(req), item = idParam(req, 'item'), { before } = beforeSchema.parse(req.query);
    res.json(itemStockSchema.parse(await run(req, (call) => call('app.item_stock_get', item, id, before))));
  });

  // ---- In, moved, out
  for (const [path, fn, input] of [['receipts', 'app.goods_receipt_post', receiptInputSchema], ['transfers', 'app.transfer_send', transferInputSchema],
    ['adjustments', 'app.adjustment_post', adjustmentInputSchema], ['supplier-returns', 'app.supplier_return_post', supplierReturnInputSchema]] as const) {
    router.post(`/stock/${path}`, async (req, res) => {
      const key = idempotencyKey(req), data = input.parse(req.body);
      res.status(201).json({ id: await run(req, (call) => call(fn, key, data)) });
    });
  }
  router.post('/stock/transfers/:id/receive', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.transfer_receive', id));
    res.status(204).end();
  });
  router.get('/branches/:id/stock-documents', async (req, res) => {
    const id = idParam(req), { kind, before } = stockDocumentsQuerySchema.parse(req.query);
    res.json(stockDocumentPageSchema.parse(await run(req, (call) => call('app.stock_document_list', id, kind, before))));
  });
  router.get('/stock-documents/:id', async (req, res) => {
    const id = idParam(req);
    res.json(stockDocumentSchema.parse(await run(req, (call) => call('app.stock_document_get', id))));
  });

  // ---- Purchase orders
  router.get('/branches/:id/orders', async (req, res) => {
    const id = idParam(req), { open, before } = ordersQuerySchema.parse(req.query);
    res.json(orderPageSchema.parse(await run(req, (call) => call('app.purchase_order_list', id, open === 'true', before))));
  });
  router.post('/orders', async (req, res) => {
    const key = idempotencyKey(req), input = orderCreateSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.purchase_order_save', null, null, key, input))));
  });
  router.get('/orders/:id', async (req, res) => {
    const id = idParam(req);
    res.json(orderSchema.parse(await run(req, (call) => call('app.purchase_order_get', id))));
  });
  router.put('/orders/:id', async (req, res) => {
    const id = idParam(req), { version, ...input } = orderUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.purchase_order_save', id, version, null, input))));
  });
  router.post('/orders/:id/move', async (req, res) => {
    const id = idParam(req), { version, action } = orderMoveSchema.parse(req.body);
    await run(req, (call) => call('app.purchase_order_move', id, version, action));
    res.status(204).end();
  });
  return router;
}
