import { z } from 'zod';
import { prescriptionDocumentSchema } from './clinical';
import { offset, optionalEmail, optionalText, pageOf } from './clinic';
import { ADJUST_REASONS, FREQUENCIES, ITEM_KINDS, LOCATION_KINDS, ORDER_STATUSES, ROUTES, STOCK_DOCUMENT_KINDS, STOCK_MOVES } from './codes';
import { patientLineSchema } from './patient';

/**
 * Items, stock, purchasing and the pharmacy (docs 1.7: IN-1 to IN-12, PH-1 to PH-10).
 * Quantities are decimal text in the item's own unit; amounts are decimal text (F-1).
 */

const version = z.number().int().positive();
const count = z.number().int();
const label = (max: number) => z.string().trim().min(1).max(max);
const text = z.string().nullable();
const day = z.iso.date();
const flag = z.boolean().default(false);
const amount = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter an amount like 25 or 25.50');
const emptyOr = (s: z.ZodType<string, string>) => z.union([z.literal('').transform(() => null), s]).nullable().default(null);
const quantity = z.string().regex(/^(?!0+(\.0+)?$)\d{1,7}(\.\d{1,2})?$/, 'Enter a quantity');
const anyQuantity = z.string().regex(/^\d{1,7}(\.\d{1,2})?$/, 'Enter a quantity');
const lines = <T extends z.ZodType>(line: T) => z.array(line).min(1).max(200);
const page = <T extends z.ZodType>(row: T) => z.object({ rows: z.array(row), more: z.boolean() });

// ---- Items
export const itemInputSchema = z.object({
  kind: z.enum(ITEM_KINDS), name: label(160), genericName: optionalText(160), strength: optionalText(60), form: optionalText(60), medicineCode: z.string().max(120).nullable().default(null), prescriptionOnly: z.boolean(),
  controlled: flag, category: optionalText(60).default(null),
  /** What is counted: a tablet, a bottle, a piece. */
  unit: label(20).default('piece'),
  /** Units in a pack, as it is bought. */
  packSize: z.number().int().min(1).max(100_000).default(1),
  barcode: optionalText(60).default(null),
  /** Of one unit. A batch can have its own. */
  price: emptyOr(amount), taxRateId: z.uuid().nullable().default(null), reorderLevel: emptyOr(anyQuantity),
});
export type ItemInput = z.input<typeof itemInputSchema>;
export const itemUpdateSchema = itemInputSchema.extend({ version, archived: flag });
export const itemSchema = z.object({
  id: z.uuid(), version: count, kind: z.enum(ITEM_KINDS), name: z.string(), genericName: text, strength: text, form: text, medicineCode: text, prescriptionOnly: z.boolean(),
  controlled: z.boolean(), category: text, unit: z.string(), packSize: count, barcode: text, price: text, taxRateId: z.uuid().nullable(), reorderLevel: text,
});
export type Item = z.infer<typeof itemSchema>;
export const itemsQuerySchema = z.object({ text: z.string().trim().max(80).default(''), offset });
export const itemPageSchema = pageOf(itemSchema);
export type ItemPage = z.infer<typeof itemPageSchema>;

const batchSchema = z.object({
  id: z.uuid(), number: text, expiresOn: text, quantity: z.string(), locationId: z.uuid(), location: z.string(), unitCost: z.string(), price: text, supplier: text, state: z.enum(['ok', 'near', 'expired']),
});
export type Batch = z.infer<typeof batchSchema>;
/** An item in one place, with its batches in the order in which they are used. */
export const stockItemSchema = z.object({
  id: z.uuid(), name: z.string(), genericName: text, kind: z.enum(ITEM_KINDS), unit: z.string(), packSize: count, barcode: text, price: text, taxRate: z.string(), prescriptionOnly: z.boolean(), controlled: z.boolean(),
  /** What can still be used here. */
  quantity: z.string(), batches: z.array(batchSchema), allergies: z.array(z.string()),
});
export type StockItem = z.infer<typeof stockItemSchema>;
/** In the body: a patient's id says who the medicine is for. */
export const itemSearchSchema = z.object({ locationId: z.uuid(), text: z.string().trim().max(80), patientId: z.uuid().nullable().default(null) });

// ---- Places and suppliers
export const locationInputSchema = z.object({ branchId: z.uuid(), name: label(80), kind: z.enum(LOCATION_KINDS) });
export const locationUpdateSchema = locationInputSchema.omit({ branchId: true }).extend({ version, archived: flag });
export const supplierInputSchema = z.object({ name: label(120), contact: optionalText(120), phone: optionalText(40), email: optionalEmail, address: optionalText(300) });
export type SupplierInput = z.input<typeof supplierInputSchema>;
export const supplierUpdateSchema = supplierInputSchema.extend({ version, archived: flag });
export const inventoryOptionsSchema = z.object({
  expiryDays: count,
  locations: z.array(z.object({ id: z.uuid(), version: count, name: z.string(), kind: z.enum(LOCATION_KINDS), branchId: z.uuid(), branch: z.string(), mine: z.boolean() })),
  suppliers: z.array(z.object({ id: z.uuid(), version: count, name: z.string(), contact: text, phone: text, email: text, address: text })),
  taxes: z.array(z.object({ id: z.uuid(), name: z.string(), rate: z.string() })), categories: z.array(z.string()),
});
export type InventoryOptions = z.infer<typeof inventoryOptionsSchema>;

// ---- Stock on hand
export const STOCK_VIEWS = ['all', 'low', 'expiring', 'expired'] as const;
export type StockView = (typeof STOCK_VIEWS)[number];
export const stockQuerySchema = z.object({ view: z.enum(STOCK_VIEWS).default('all'), text: z.string().trim().max(80).default(''), offset });
export const stockSchema = z.object({
  value: z.string(), low: count, expiring: count, expired: count, total: count,
  rows: z.array(z.object({
    id: z.uuid(), name: z.string(), category: text, unit: z.string(), packSize: count, price: text, reorderLevel: text, quantity: z.string(), near: z.string(), expired: z.string(), value: z.string(), nextExpiry: text, low: z.boolean(),
  })),
});
export type Stock = z.infer<typeof stockSchema>;
export const beforeSchema = z.object({ before: z.uuid().nullable().default(null) });
export const itemStockSchema = page(z.object({
  id: z.uuid(), day: z.string(), time: z.string(), kind: z.enum(STOCK_MOVES), quantity: z.string(), location: z.string(), batch: text, expiresOn: text, documentId: z.uuid().nullable(), reason: z.enum(ADJUST_REASONS).nullable(), by: z.string(),
})).extend({ id: z.uuid(), name: z.string(), unit: z.string(), reorderLevel: text, price: text, controlled: z.boolean(), quantity: z.string(), batches: z.array(batchSchema) });
export type ItemStock = z.infer<typeof itemStockSchema>;
export const stockAlertsSchema = z.object({ low: count, expiring: count, expired: count, incoming: count, toDispense: count.nullable() });
export type StockAlerts = z.infer<typeof stockAlertsSchema>;

// ---- Goods in, moved, out
export const receiptInputSchema = z.object({
  locationId: z.uuid(), supplierId: z.uuid().nullable(), orderId: z.uuid().nullable().default(null), reference: optionalText(60), note: optionalText(300),
  lines: lines(z.object({
    itemId: z.uuid(), quantity,
    /** What the whole line cost, as on the supplier's invoice. */
    cost: amount, number: optionalText(60), expiresOn: z.union([z.literal('').transform(() => null), day]).nullable(), price: emptyOr(amount), orderItemId: z.uuid().nullable().default(null),
  })),
});
export type ReceiptInput = z.input<typeof receiptInputSchema>;
export const transferInputSchema = z.object({ locationId: z.uuid(), toLocationId: z.uuid(), note: optionalText(300), lines: lines(z.object({ itemId: z.uuid(), batchId: z.uuid().nullable().default(null), quantity })) });
export type TransferInput = z.input<typeof transferInputSchema>;
const batchLine = z.object({ batchId: z.uuid(), quantity });
export const adjustmentInputSchema = z.discriminatedUnion('reason', [
  z.object({ reason: z.literal('count'), locationId: z.uuid(), note: optionalText(300), lines: lines(z.object({ batchId: z.uuid(), quantity: anyQuantity })) }),
  z.object({ reason: z.enum(['used', 'damaged', 'expired', 'lost']), locationId: z.uuid(), note: optionalText(300), lines: lines(batchLine) }),
]);
export type AdjustmentInput = z.input<typeof adjustmentInputSchema>;
export const supplierReturnInputSchema = z.object({ locationId: z.uuid(), supplierId: z.uuid(), reference: optionalText(60), note: label(300), lines: lines(batchLine) });
export type SupplierReturnInput = z.input<typeof supplierReturnInputSchema>;
const documentLine = z.object({
  id: z.uuid(), kind: z.enum(STOCK_DOCUMENT_KINDS), day: z.string(), time: z.string(), branch: z.string(), location: z.string(), toBranch: text, toLocation: text, reason: z.enum(ADJUST_REASONS).nullable(), reference: text, note: text,
  cost: text, supplier: text, orderId: z.uuid().nullable(), order: text, by: z.string(), receivedBy: text, waiting: z.boolean(), canReceive: z.boolean(), items: count,
});
export const stockDocumentsQuerySchema = beforeSchema.extend({ kind: z.enum(STOCK_DOCUMENT_KINDS).nullable().default(null) });
export const stockDocumentPageSchema = page(documentLine);
export type StockDocumentPage = z.infer<typeof stockDocumentPageSchema>;
export const stockDocumentSchema = documentLine.extend({
  lines: z.array(z.object({ id: z.uuid(), itemId: z.uuid(), name: z.string(), unit: z.string(), batch: text, expiresOn: text, quantity: z.string(), cost: z.string() })),
});
export type StockDocument = z.infer<typeof stockDocumentSchema>;

// ---- Purchase orders
const orderInput = z.object({
  supplierId: z.uuid(), expectedOn: z.union([z.literal('').transform(() => null), day]).nullable(), note: optionalText(300),
  lines: z.array(z.object({ itemId: z.uuid(), quantity, cost: emptyOr(amount) })).max(200),
});
export const orderCreateSchema = orderInput.extend({ branchId: z.uuid() });
export const orderUpdateSchema = orderInput.extend({ version });
export type OrderInput = z.input<typeof orderInput>;
export const ORDER_ACTIONS = ['approve', 'send', 'close', 'cancel'] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];
export const orderMoveSchema = z.object({ version, action: z.enum(ORDER_ACTIONS) });
export const ordersQuerySchema = beforeSchema.extend({ open: z.enum(['true', 'false']).default('true') });
export const orderPageSchema = page(z.object({ id: z.uuid(), number: text, status: z.enum(ORDER_STATUSES), supplier: z.string(), day: z.string(), expectedOn: text, cost: z.string() }));
export type OrderPage = z.infer<typeof orderPageSchema>;
export const orderSchema = z.object({
  id: z.uuid(), version: count, number: text, status: z.enum(ORDER_STATUSES), branchId: z.uuid(), supplierId: z.uuid(), day: text, expectedOn: text, note: text, by: z.string(), approvedBy: text,
  supplier: z.object({ name: z.string(), contact: text, phone: text, email: text, address: text }),
  head: z.object({ clinic: z.string(), hasLogo: z.boolean(), branch: z.string(), address: text, phone: text }),
  lines: z.array(z.object({ id: z.uuid(), itemId: z.uuid(), name: z.string(), kind: z.enum(ITEM_KINDS), unit: z.string(), packSize: count, price: text, quantity: z.string(), cost: text, received: z.string() })),
});
export type Order = z.infer<typeof orderSchema>;

// ---- The pharmacy
export const dispenseQueueSchema = z.array(z.object({
  id: z.uuid(), number: z.string(), day: z.string(), time: z.string(), patient: patientLineSchema, practitioner: z.string(), partly: z.boolean(), validUntil: z.string(), medicines: count,
}));
export type DispenseQueue = z.infer<typeof dispenseQueueSchema>;
export const dispenseSchema = prescriptionDocumentSchema.extend({
  lines: z.array(z.object({ id: z.uuid(), left: z.string(), options: z.array(stockItemSchema.extend({ prescribed: z.boolean() })) })),
  earlier: z.array(z.object({ id: z.uuid(), day: z.string(), by: z.string() })),
});
export type Dispense = z.infer<typeof dispenseSchema>;
export const dispenseInputSchema = z.object({
  locationId: z.uuid(),
  lines: lines(z.object({
    prescriptionItemId: z.uuid(), itemId: z.uuid(), batchId: z.uuid().nullable().default(null), quantity,
    /** Nothing more will be given for this line. */
    complete: flag, substitutionReason: optionalText(300), overrideReason: optionalText(300),
  })),
});
export type DispenseInput = z.input<typeof dispenseInputSchema>;
export const saleInputSchema = z.object({
  locationId: z.uuid(), patientId: z.uuid().nullable(), payment: z.object({ methodId: z.uuid(), reference: optionalText(100) }).nullable(),
  lines: lines(z.object({ itemId: z.uuid(), batchId: z.uuid().nullable().default(null), quantity, overrideReason: optionalText(300) })),
});
export type SaleInput = z.input<typeof saleInputSchema>;
export const handedOutSchema = z.object({ id: z.uuid(), invoiceId: z.uuid().nullable(), paymentId: z.uuid().nullable().default(null) });
export type HandedOut = z.infer<typeof handedOutSchema>;
export const returnInputSchema = z.object({ reason: label(300), lines: lines(z.object({ id: z.uuid(), quantity })) });
export type ReturnInput = z.input<typeof returnInputSchema>;
export const dispensationsQuerySchema = z.object({ branchId: z.uuid(), text: z.string().trim().max(80).default(''), before: z.uuid().nullable().default(null) });
export const dispensationPageSchema = page(z.object({ id: z.uuid(), day: z.string(), time: z.string(), patient: patientLineSchema.nullable(), invoice: text, prescription: text, by: z.string(), items: z.string() }));
export type DispensationPage = z.infer<typeof dispensationPageSchema>;
export const dispensationSchema = z.object({
  id: z.uuid(), day: z.string(), time: z.string(), patientId: z.uuid().nullable(), invoiceId: z.uuid().nullable(), invoice: text, prescriptionId: z.uuid().nullable(), prescription: text, by: z.string(),
  head: z.object({ clinic: z.string(), branch: z.string(), address: text, phone: text, patient: text, mrn: text }),
  items: z.array(z.object({
    id: z.uuid(), name: z.string(), unit: z.string(), quantity: z.string(), batch: text, expiresOn: text, substitutionReason: text, returned: z.string(),
    dose: text, route: z.enum(ROUTES).nullable(), frequency: z.enum(FREQUENCIES).nullable(), durationDays: count.nullable(), instructions: text,
  })),
});
export type Dispensation = z.infer<typeof dispensationSchema>;

// ---- Reports
export const stockReportSchema = z.object({
  value: z.string(), onTheWay: z.string(), byKind: z.array(z.object({ kind: z.enum(ITEM_KINDS), value: z.string() })),
  rows: z.array(z.object({ branch: z.string(), name: z.string(), unit: z.string(), quantity: z.string(), value: z.string(), low: z.boolean() })),
});
export type StockReport = z.infer<typeof stockReportSchema>;
export const expiryReportSchema = z.object({
  days: count, expired: z.string(), expiring: z.string(),
  rows: z.array(z.object({ branch: z.string(), location: z.string(), name: z.string(), unit: z.string(), batch: text, expiresOn: z.string(), quantity: z.string(), value: z.string(), expired: z.boolean() })),
});
export type ExpiryReport = z.infer<typeof expiryReportSchema>;
export const movementReportSchema = z.object({
  rows: z.array(z.object({ name: z.string(), unit: z.string(), opening: z.string(), received: z.string(), sold: z.string(), moved: z.string(), adjusted: z.string(), returned: z.string(), closing: z.string() })),
});
export type MovementReport = z.infer<typeof movementReportSchema>;
export const purchasesReportSchema = z.object({
  cost: z.string(), bySupplier: z.array(z.object({ name: text, cost: z.string() })), byItem: z.array(z.object({ name: z.string(), unit: z.string(), quantity: z.string(), cost: z.string() })),
});
export type PurchasesReport = z.infer<typeof purchasesReportSchema>;
export const pharmacyReportSchema = z.object({
  revenue: z.string(), cost: z.string(), margin: z.string(), prescriptions: count, sales: count,
  rows: z.array(z.object({ name: z.string(), unit: z.string(), quantity: z.string(), revenue: z.string(), cost: z.string(), margin: z.string() })),
});
export type PharmacyReport = z.infer<typeof pharmacyReportSchema>;
export const controlledReportSchema = z.object({
  rows: z.array(z.object({
    id: z.uuid(), day: z.string(), time: z.string(), branch: z.string(), item: z.string(), unit: z.string(), kind: z.enum(STOCK_MOVES), quantity: z.string(), balance: z.string(), batch: text, by: z.string(),
    reason: z.enum(ADJUST_REASONS).nullable(), supplier: text, prescription: text, prescriber: text, patient: text,
  })),
});
export type ControlledReport = z.infer<typeof controlledReportSchema>;
