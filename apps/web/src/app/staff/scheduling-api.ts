import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  API_BASE, type Appointment, type BookInput, type Calendar, type Dashboard, type PatientAppointments, type Queue, type QueueAction, type RecallPage, type RecallInput, type Reminder, type RescheduleInput,
  type Saved, type Slot, type Ticket, type WalkInInput,
} from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

/** Calendar, booking, queue, recalls. What is free and what is allowed is decided by the database. */
@Injectable({ providedIn: 'root' })
export class SchedulingApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string, params: Record<string, string | number> = {}) => firstValueFrom(this.http.get<T>(this.url(path), { params }));
  private post = <T = null>(path: string, body: unknown = {}, key?: string) => firstValueFrom(this.http.post<T>(this.url(path), body, key ? { headers: idempotencyHeaders(key) } : {}));
  private put = <T = Saved>(path: string, body: unknown) => firstValueFrom(this.http.put<T>(this.url(path), body));

  calendar = (branch: string, from: string, days: number) => this.get<Calendar>(`branches/${branch}/calendar`, { from, days });
  dashboard = (branch: string) => this.get<Dashboard>(`branches/${branch}/dashboard`);
  free = (branch: string, q: { serviceId: string; practitionerId: string; from: string; days: number; except: string }) =>
    this.get<Slot[]>(`branches/${branch}/availability`, Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')));

  /** The same key for every try of one booking, so it can never be made twice (A-4). */
  book = (key: string, data: BookInput) => this.post<{ id: string }>('appointments', data, key);
  appointment = (id: string) => this.get<Appointment>(`appointments/${id}`);
  change = (id: string, data: RescheduleInput) => this.put(`appointments/${id}`, data);
  confirm = (id: string) => this.post(`appointments/${id}/confirm`);
  noShow = (id: string) => this.post(`appointments/${id}/no-show`);
  noAnswer = (id: string) => this.post(`appointments/${id}/no-answer`);
  cancel = (id: string, reason: string, following: boolean) => this.post<{ cancelled: number }>(`appointments/${id}/cancel`, { reason, following });
  checkIn = (id: string) => this.post<Ticket>(`appointments/${id}/check-in`);
  ofPatient = (id: string) => this.get<PatientAppointments>(`patients/${id}/appointments`);

  queue = (branch: string) => this.get<Queue>(`branches/${branch}/queue`);
  walkIn = (key: string, data: WalkInInput) => this.post<Ticket>('walk-ins', data, key);
  callNext = (branch: string, practitionerId: string) => this.post<Ticket | null>(`branches/${branch}/queue/next`, { practitionerId });
  move = (ticket: string, action: QueueAction, practitionerId: string | null = null) => this.post(`queue/${ticket}`, { action, practitionerId });

  reminders = (branch: string) => this.get<Reminder[]>(`branches/${branch}/reminders`);
  recalls = (branch: string, days: number, offset: number) => this.get<RecallPage>(`branches/${branch}/recalls`, { days, offset });
  addRecall = (data: RecallInput) => this.post<Saved>('recalls', data);
  saveRecall = (id: string, data: { version: number; reason: string; dueOn: string; status: 'due' | 'contacted' | 'dismissed' }) => this.put(`recalls/${id}`, data);
}
