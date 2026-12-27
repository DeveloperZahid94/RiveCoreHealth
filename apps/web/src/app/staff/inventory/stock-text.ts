import { computed, inject, Pipe, type PipeTransform, resource, signal } from '@angular/core';
import type { AdjustReason, ItemKind, LocationKind, OrderStatus, StockDocumentKind, StockMove } from '@rivecore/contracts';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { StockApi } from '../stock-api';

export const ITEM_KIND_LABEL: Record<ItemKind, string> = { medicine: 'staff.itemKind.medicine', consumable: 'staff.itemKind.consumable', material: 'staff.itemKind.material', retail: 'staff.itemKind.retail' };
export const LOCATION_LABEL: Record<LocationKind, string> = { pharmacy: 'staff.place.pharmacy', store: 'staff.place.store', room: 'staff.place.room' };
export const DOCUMENT_LABEL: Record<StockDocumentKind, string> = {
  receipt: 'staff.stockDoc.receipt', transfer: 'staff.stockDoc.transfer', adjustment: 'staff.stockDoc.adjustment', supplier_return: 'staff.stockDoc.supplierReturn', patient_return: 'staff.stockDoc.patientReturn',
};
export const MOVE_LABEL: Record<StockMove, string> = {
  receipt: 'staff.stockDoc.receipt', dispense: 'staff.move.dispense', sale: 'staff.move.sale', patient_return: 'staff.stockDoc.patientReturn', transfer_out: 'staff.move.out', transfer_in: 'staff.move.in',
  adjustment: 'staff.stockDoc.adjustment', supplier_return: 'staff.stockDoc.supplierReturn',
};
export const REASON_LABEL: Record<AdjustReason, string> = { count: 'staff.reason.count', used: 'staff.reason.used', damaged: 'staff.reason.damaged', expired: 'staff.reason.expired', lost: 'staff.reason.lost' };
export const ORDER_STATUS: Record<OrderStatus, { label: string; badge: string }> = {
  draft: { label: 'staff.order.draft', badge: 'rc-badge-warning' }, approved: { label: 'staff.order.approved', badge: 'rc-badge-info' }, sent: { label: 'staff.order.sent', badge: 'rc-badge-info' },
  partly_received: { label: 'staff.order.partly', badge: 'rc-badge-warning' }, received: { label: 'staff.order.received', badge: 'rc-badge-success' }, closed: { label: 'staff.order.closed', badge: '' }, cancelled: { label: 'staff.order.cancelled', badge: '' },
};
/** More than nothing, two decimals. */
export const QUANTITY = /^(?!0+(\.0+)?$)\d{1,7}(\.\d{1,2})?$/;

/** What one unit costs: often less than a cent, so with up to four decimals. */
@Pipe({ name: 'unitCost' })
export class UnitCostPipe implements PipeTransform {
  private readonly store = inject(ClinicStore);
  transform = (cost: string) => new Intl.NumberFormat(this.store.clinic()?.locale ?? 'en', { style: 'currency', currency: this.store.clinic()?.currency ?? 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(cost));
}

const KEY = 'rc-stock-place';
/** The places of this branch, and the one this computer works in. */
export function injectPlaces() {
  const api = inject(StockApi), branch = inject(BranchStore), chosen = signal(localStorage.getItem(KEY));
  const options = resource({ loader: () => api.options() });
  const all = computed(() => (options.hasValue() ? options.value().locations : []));
  const here = computed(() => all().filter((l) => l.mine && l.branchId === branch.id()));
  const id = computed(() => (here().find((l) => l.id === chosen()) ?? here()[0])?.id);
  const choose = (place: string) => {
    localStorage.setItem(KEY, place);
    chosen.set(place);
  };
  return { options, all, here, id, choose, suppliers: computed(() => (options.hasValue() ? options.value().suppliers : [])) };
}
export type Places = ReturnType<typeof injectPlaces>;
