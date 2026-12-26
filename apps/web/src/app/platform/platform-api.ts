import { HttpClient, type HttpParams } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import type { CanActivateFn } from '@angular/router';
import {
  type Admin, API_BASE, type AuditList, type ClinicDetail, type ClinicList, type ClinicOnboard, type Invited, type Overview, type Plan,
  type PlanInput, type PlatformMe, type PlatformRole, type Reference, type TenantStatus,
} from '@rivecore/contracts';
import { firstValueFrom } from 'rxjs';

type Query = Parameters<HttpClient['get']>[1] extends { params?: infer P } | undefined ? Exclude<P, HttpParams> : never;

@Injectable({ providedIn: 'root' })
export class PlatformApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/platform/${path}`;
  private get = <T>(path: string, params: Record<string, string | undefined> = {}) =>
    firstValueFrom(this.http.get<T>(this.url(path), { params: Object.fromEntries(Object.entries(params).filter(([, v]) => v)) as Query }));
  private post = <T = null>(path: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(this.url(path), body));
  private put = (path: string, body: unknown) => firstValueFrom(this.http.put<null>(this.url(path), body));

  /** The signed-in admin. Actions are hidden by role; the database decides. */
  readonly me = signal<PlatformMe | null>(null);
  readonly isSuperAdmin = computed(() => this.me()?.role === 'super_admin');
  readonly managesPlans = computed(() => this.isSuperAdmin() || this.me()?.role === 'billing');
  loadMe = async () => this.me.set(await this.get<PlatformMe>('me'));

  overview = () => this.get<Overview>('overview');
  reference = () => this.get<Reference>('reference');
  plans = () => this.get<Plan[]>('plans');
  createPlan = (code: string, plan: PlanInput) => this.post('plans', { code, ...plan });
  updatePlan = (code: string, version: number, plan: PlanInput) => this.put(`plans/${code}`, { version, ...plan });

  clinics = (q: string, status: string, cursor?: string) => this.get<ClinicList>('clinics', { q, status, cursor });
  clinic = (id: string) => this.get<ClinicDetail>(`clinics/${id}`);
  onboard = (input: ClinicOnboard) => this.post<Invited>('clinics', input);
  saveProfile = (id: string, input: unknown) => this.put(`clinics/${id}`, input);
  saveSubscription = (id: string, input: unknown) => this.put(`clinics/${id}/subscription`, input);
  setStatus = (id: string, status: TenantStatus, reason: string) => this.post(`clinics/${id}/status`, { status, reason });
  inviteOwner = (id: string, userId: string) => this.post<Invited>(`clinics/${id}/owners/${userId}/invitation`);

  admins = () => this.get<Admin[]>('admins');
  inviteAdmin = (input: { email: string; fullName: string; role: PlatformRole }) => this.post<Invited>('admins', input);
  reinviteAdmin = (id: string) => this.post<Invited>(`admins/${id}/invitation`);
  updateAdmin = (id: string, version: number, role: PlatformRole, enabled: boolean) => this.put(`admins/${id}`, { version, role, enabled });
  resetTwoStep = (id: string) => this.post(`admins/${id}/two-step-reset`);
  signOutAdmin = (id: string) => this.post(`admins/${id}/sign-out`);

  audit = (clinic?: string, cursor?: string) => this.get<AuditList>('audit', { clinic, cursor });
}

export const meLoaded: CanActivateFn = async () => {
  await inject(PlatformApi).loadMe();
  return true;
};
