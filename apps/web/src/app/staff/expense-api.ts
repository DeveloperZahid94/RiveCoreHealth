import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { API_BASE, type Expense, type ExpenseCategoryInput, type ExpenseInput, type ExpenseOptions, type ExpensePaymentInput, type ExpenseRepeat, type ExpenseRepeatInput, type ExpenseReport, type Expenses, type ExpenseSearch, type PayeeInput } from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';
import type { Period } from './billing-api';

/** What the clinic spends (docs 1.7, EX). The database calculates every amount. */
@Injectable({ providedIn: 'root' })
export class ExpenseApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string, params: Record<string, string> = {}) => firstValueFrom(this.http.get<T>(this.url(path), { params: Object.fromEntries(Object.entries(params).filter(([, v]) => v)) }));
  private post = <T = null>(path: string, body: unknown = {}, key?: string) => firstValueFrom(this.http.post<T>(this.url(path), body, key ? { headers: idempotencyHeaders(key) } : {}));
  private put = (path: string, body: unknown) => firstValueFrom(this.http.put<null>(this.url(path), body));
  private delete = (path: string) => firstValueFrom(this.http.delete<null>(this.url(path)));

  options = () => this.get<ExpenseOptions>('expenses/options');
  find = (branch: string, search: ExpenseSearch) => this.post<Expenses>(`branches/${branch}/expenses/search`, search);
  one = (id: string) => this.get<Expense>(`expenses/${id}`);
  report = (p: Period) => this.get<ExpenseReport>('expenses/report', p);
  add = (key: string, data: ExpenseInput) => this.post<{ id: string }>('expenses', data, key);
  pay = (key: string, id: string, data: ExpensePaymentInput) => this.post(`expenses/${id}/payments`, data, key);
  takeBack = (payment: string) => this.post(`expense-payments/${payment}/reverse`);
  reverse = (id: string, reason: string | null) => this.post(`expenses/${id}/reverse`, { reason });
  addReceipt = (id: string, fileId: string) => this.post(`expenses/${id}/receipts`, { fileId });
  removeReceipt = (receipt: string) => this.delete(`expense-receipts/${receipt}`);
  saveCategory = (code: string | null, version: number, data: ExpenseCategoryInput) => (code ? this.put(`expense-categories/${code}`, { version, ...data }) : this.post('expense-categories', data));
  savePayee = (id: string | null, version: number, data: PayeeInput) => (id ? this.put(`payees/${id}`, { version, ...data }) : this.post('payees', data));
  repeats = (branch: string) => this.get<ExpenseRepeat[]>(`branches/${branch}/expense-repeats`);
  saveRepeat = (id: string | null, version: number, data: ExpenseRepeatInput) => (id ? this.put(`expense-repeats/${id}`, { version, ...data }) : this.post('expense-repeats', data));
}
