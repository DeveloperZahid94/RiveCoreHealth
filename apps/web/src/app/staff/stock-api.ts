import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  type AdjustmentInput, API_BASE, type Dispensation, type DispensationPage, type Dispense, type DispenseInput, type DispenseQueue, type HandedOut, type InventoryOptions, type ItemInput, type ItemPage, type ItemStock, type LocationKind,
  type Order, type OrderAction, type OrderInput, type OrderPage, type ReceiptInput, type ReportKind, type ReturnInput, type SaleInput, type Saved, type Stock, type StockAlerts, type StockDocument, type StockDocumentKind,
  type StockDocumentPage, type StockItem, type StockView, type SupplierInput, type SupplierReturnInput, type TransferInput,
} from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';
import type { Period } from './billing-api';

type Id = { id: string };
type Changed = { version: number; archived?: boolean };

/** Items, stock, purchase orders and the pharmacy. The database decides what a quantity becomes. */
@Injectable({ providedIn: 'root' })
export class StockApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string, params: Record<string, string | null | undefined> = {}) => firstValueFrom(this.http.get<T>(this.url(path), { params: Object.fromEntries(Object.entries(params).filter((e): e is [string, string] => !!e[1])) }));
  /** The same key for every try of one delivery or sale, so it can never be counted twice (A-4). */
  private post = <T = null>(path: string, body: unknown = {}, key?: string) => firstValueFrom(this.http.post<T>(this.url(path), body, key ? { headers: idempotencyHeaders(key) } : {}));
  private save = <T = Saved>(path: string, id: string | null, data: unknown) => (id ? firstValueFrom(this.http.put<T>(this.url(`${path}/${id}`), data)) : this.post<T>(path, data));

  options = () => this.get<InventoryOptions>('inventory/options');
  items = (text: string, offset: number) => this.get<ItemPage>('items', { text, offset: String(offset) });
  saveItem = (id: string | null, data: ItemInput & Partial<Changed>) => this.save('items', id, data);
  findItems = (locationId: string, text: string, patientId: string | null = null) => this.post<StockItem[]>('items/search', { locationId, text, patientId });
  saveLocation = (id: string | null, data: { branchId?: string; name: string; kind: LocationKind } & Partial<Changed>) => this.save('locations', id, data);
  saveSupplier = (id: string | null, data: SupplierInput & Partial<Changed>) => this.save('suppliers', id, data);

  stock = (branch: string, view: StockView, text: string, offset: number) => this.get<Stock>(`branches/${branch}/stock`, { view, text, offset: String(offset) });
  alerts = (branch: string) => this.get<StockAlerts>(`branches/${branch}/stock/alerts`);
  item = (branch: string, item: string, before?: string | null) => this.get<ItemStock>(`branches/${branch}/stock/${item}`, { before });

  receive = (key: string, data: ReceiptInput) => this.post<Id>('stock/receipts', data, key);
  transfer = (key: string, data: TransferInput) => this.post<Id>('stock/transfers', data, key);
  adjust = (key: string, data: AdjustmentInput) => this.post<Id>('stock/adjustments', data, key);
  sendBack = (key: string, data: SupplierReturnInput) => this.post<Id>('stock/supplier-returns', data, key);
  arrived = (transfer: string) => this.post(`stock/transfers/${transfer}/receive`);
  documents = (branch: string, kind: StockDocumentKind | '', before?: string | null) => this.get<StockDocumentPage>(`branches/${branch}/stock-documents`, { kind, before });
  document = (id: string) => this.get<StockDocument>(`stock-documents/${id}`);

  orders = (branch: string, open: boolean, before?: string | null) => this.get<OrderPage>(`branches/${branch}/orders`, { open: String(open), before });
  order = (id: string) => this.get<Order>(`orders/${id}`);
  addOrder = (key: string, data: OrderInput & { branchId: string }) => this.post<Saved>('orders', data, key);
  changeOrder = (id: string, data: OrderInput & { version: number }) => this.save('orders', id, data);
  moveOrder = (id: string, version: number, action: OrderAction) => this.post(`orders/${id}/move`, { version, action });

  queue = (branch: string) => this.get<DispenseQueue>(`branches/${branch}/dispense-queue`);
  toDispense = (prescription: string, location: string) => this.get<Dispense>(`prescriptions/${prescription}/dispense/${location}`);
  dispense = (key: string, prescription: string, data: DispenseInput) => this.post<HandedOut>(`prescriptions/${prescription}/dispense`, data, key);
  sell = (key: string, data: SaleInput) => this.post<HandedOut>('sales', data, key);
  given = (branchId: string, text: string, before: string | null = null) => this.post<DispensationPage>('dispensations/search', { branchId, text, before });
  dispensation = (id: string) => this.get<Dispensation>(`dispensations/${id}`);
  takeBack = (key: string, dispensation: string, data: ReturnInput) => this.post<Id>(`dispensations/${dispensation}/returns`, data, key);

  report = <T>(kind: ReportKind, { from, to, branchId }: Period) => this.get<T>(`reports/${kind}`, { from, to, branchId });
}
