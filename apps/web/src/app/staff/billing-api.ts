import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import {
  API_BASE, type AppointmentsReport, type BillingOptions, type BillingToday, type BranchesReport, type CollectionsReport, type CreditInput, type ExpenseInput, type Expenses, type Invoice, type InvoiceInput, type InvoicePage, type InvoiceSearch, type OutstandingReport,
  type PatientBilling, type PatientsReport, type PaymentInput, type ProfitReport, type Receipt, type RefundInput, type ReportKind, type RevenueReport, type TrendsReport,
} from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

type Id = { id: string };
export type Period = { from: string; to: string; branchId: string };

/** Invoices, payments, expenses, financial reports. The database calculates every amount. */
@Injectable({ providedIn: 'root' })
export class BillingApi {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string, params: Record<string, string> = {}) => firstValueFrom(this.http.get<T>(this.url(path), { params: Object.fromEntries(Object.entries(params).filter(([, v]) => v)) }));
  /** The same key for every try of one payment or invoice, so it can never be made twice (A-4). */
  private post = <T = null>(path: string, body: unknown = {}, key?: string) => firstValueFrom(this.http.post<T>(this.url(path), body, key ? { headers: idempotencyHeaders(key) } : {}));

  options = () => this.get<BillingOptions>('billing/options');
  today = (branch: string) => this.get<BillingToday>(`branches/${branch}/billing`);
  ofPatient = (id: string) => this.get<PatientBilling>(`patients/${id}/billing`);

  /** Makes the invoice of a visit, or finds it, and opens it. */
  openVisit = async (encounter: string) => this.show((await this.post<Id>(`encounters/${encounter}/invoice`)).id);
  /** An empty draft for a patient, opened. */
  openNew = async (key: string, patientId: string, branchId: string) => this.show((await this.post<Id>('invoices', { patientId, branchId, items: [] }, key)).id);
  private show = (id: string) => this.router.navigate(['/billing', id]);

  find = (q: InvoiceSearch) => this.post<InvoicePage>('invoices/search', q);
  invoice = (id: string) => this.get<Invoice>(`invoices/${id}`);
  save = (id: string, data: InvoiceInput & { version: number }) => firstValueFrom(this.http.put<{ version: number }>(this.url(`invoices/${id}`), data));
  discard = (id: string, version: number) => this.post(`invoices/${id}/void`, { version });
  issue = (id: string, version: number) => this.post<{ number: string }>(`invoices/${id}/issue`, { version });
  credit = (key: string, id: string, data: CreditInput) => this.post<Id>(`invoices/${id}/credit-notes`, data, key);

  pay = (key: string, data: PaymentInput) => this.post<Id>('payments', data, key);
  refund = (key: string, payment: string, data: RefundInput) => this.post<Id>(`payments/${payment}/refunds`, data, key);
  receipt = (id: string) => this.get<Receipt>(`payments/${id}`);

  expenses = (branch: string, from: string, to: string) => this.get<Expenses>(`branches/${branch}/expenses`, { from, to });
  addExpense = (key: string, data: ExpenseInput) => this.post<Id>('expenses', data, key);
  reverseExpense = (id: string) => this.post(`expenses/${id}/reverse`);

  revenue = (p: Period) => this.get<RevenueReport>('reports/revenue', p);
  collections = (p: Period) => this.get<CollectionsReport>('reports/collections', p);
  profit = (p: Period) => this.get<ProfitReport>('reports/profit', p);
  appointments = (p: Period) => this.get<AppointmentsReport>('reports/appointments', p);
  patients = (p: Period) => this.get<PatientsReport>('reports/patients', p);
  branches = ({ from, to }: Period) => this.get<BranchesReport>('reports/branches', { from, to });
  trends = (p: Period) => this.get<TrendsReport>('reports/trends', p);
  outstanding = (branchId: string) => this.get<OutstandingReport>('reports/outstanding', { branchId });
  /** The report once more, for a file. The server remembers who asked. */
  export = <T>(report: ReportKind, { branchId, ...p }: Period) => this.post<T>('reports/export', { ...p, report, ...(branchId ? { branchId } : {}) });
}
