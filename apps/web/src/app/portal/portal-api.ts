import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  API_BASE, type BookableTimes, type Hold, type HoldInput, type PortalAppointment, type PortalBills, type PortalBookInput, type PortalInvoice, type PortalMe, type PortalMeInput, type PortalMoveInput,
  type PortalPersonInput, type PortalPrescriptionDetail, type PortalRecords, type ReviewInput,
} from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';
import { PortalStore } from './portal.store';

export interface TimesFor { branchId: string; serviceId: string; /** The visit being moved. */ visitId?: string }

@Injectable({ providedIn: 'root' })
export class PortalApi {
  private readonly http = inject(HttpClient);
  private readonly store = inject(PortalStore);
  private get = <T>(path: string, params: Record<string, string> = {}) => firstValueFrom(this.http.get<T>(`${API_BASE}/portal/${path}`, { params }));
  private post = <T>(path: string, body: unknown = {}, headers: Record<string, string> = {}) => firstValueFrom(this.http.post<T>(`${API_BASE}/portal/${path}`, body, { headers }));

  // ---- Before signing in
  times = ({ branchId, serviceId, visitId }: TimesFor, practitionerId: string, from: string): Promise<BookableTimes> => {
    const params = { ...(practitionerId ? { practitionerId } : {}), ...(from ? { from } : {}) };
    return visitId ? this.get(`visits/${visitId}/times`, params) : firstValueFrom(this.http.get<BookableTimes>(this.store.url('/times'), { params: { ...params, branchId, serviceId } }));
  };
  hold = (input: HoldInput) => firstValueFrom(this.http.post<Hold>(this.store.url('/hold'), input));
  release = (hold: string) => firstValueFrom(this.http.post<null>(this.store.url('/hold/release'), { hold }, { keepalive: true }));

  // ---- The account
  me = () => this.get<PortalMe>('me');
  saveMe = (input: PortalMeInput) => firstValueFrom(this.http.put<null>(`${API_BASE}/portal/me`, input));
  addPerson = async (input: PortalPersonInput) => (await this.post<{ patientId: string }>('me/people', input)).patientId;
  endAll = () => this.post<null>('me/sessions/end-all');

  // ---- Visits
  visits = () => this.get<PortalAppointment[]>('visits');
  book = (key: string, input: PortalBookInput) => this.post<PortalAppointment>('visits', input, idempotencyHeaders(key));
  cancel = (id: string, reason: string) => this.post<PortalAppointment>(`visits/${id}/cancel`, { reason });
  move = (id: string, input: PortalMoveInput) => this.post<PortalAppointment>(`visits/${id}/move`, input);

  review = (id: string, input: ReviewInput) => firstValueFrom(this.http.put<null>(`${API_BASE}/portal/visits/${id}/review`, input));

  // ---- Records
  records = (patientId: string) => this.get<PortalRecords>(`people/${patientId}/records`);
  bills = (patientId: string) => this.get<PortalBills>(`people/${patientId}/bills`);
  prescription = (id: string) => this.get<PortalPrescriptionDetail>(`rx/${id}`);
  invoice = (id: string) => this.get<PortalInvoice>(`bills/${id}`);
  file = (id: string) => firstValueFrom(this.http.get(`${API_BASE}/portal/files/${id}`, { responseType: 'blob' }));
  acceptPlan = (id: string, version: number) => this.post<null>(`plans/${id}/accept`, { version });
}
