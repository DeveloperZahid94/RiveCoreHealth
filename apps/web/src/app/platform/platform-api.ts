import { HttpClient, type HttpParams } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import type { CanActivateFn } from '@angular/router';
import {
  type Added, type Admin, type Announcement, type AnnouncementInput, API_BASE, type AuditList, type Channel, type Channels, type ChannelTest, type EmailChannelInput, type PatientMessage, type WhatsappChannelInput, type Backup, type CatalogueMedicineInput, type Category, type CategoryInput, type ClinicDelete, type ClinicDetail, type ClinicList, type ClinicOnboard, type ClinicSiteData, type Download, type Invited, type MedicinePage, type Operations, type Overview, type Plan,
  type PlanInput, type PlatformMe, type PlatformRole, type Proof, type Reference, type SiteSettings, type SiteTemplate, type SiteTemplateInput, type SubscriptionPayment, type SubscriptionPaymentInput, type SupportAsk, type SupportGrant, type TemporaryPassword, type TenantStatus, type Usage,
} from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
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
  readonly supports = computed(() => this.isSuperAdmin() || this.me()?.role === 'support');
  loadMe = async () => this.me.set(await this.get<PlatformMe>('me'));

  overview = () => this.get<Overview>('overview');
  reference = () => this.get<Reference>('reference');
  plans = () => this.get<Plan[]>('plans');
  createPlan = (code: string, plan: PlanInput) => this.post('plans', { code, ...plan });
  updatePlan = (code: string, version: number, plan: PlanInput) => this.put(`plans/${code}`, { version, ...plan });

  clinics = (q: string, status: string, cursor?: string) => this.get<ClinicList>('clinics', { q, status, cursor });
  clinic = (id: string) => this.get<ClinicDetail>(`clinics/${id}`);
  onboard = (input: ClinicOnboard) => this.post<Added>('clinics', input);
  saveProfile = (id: string, input: unknown) => this.put(`clinics/${id}`, input);
  saveSubscription = (id: string, input: unknown) => this.put(`clinics/${id}/subscription`, input);
  setStatus = (id: string, status: TenantStatus, reason: string) => this.post(`clinics/${id}/status`, { status, reason });
  inviteOwner = (id: string, userId: string) => this.post<Invited>(`clinics/${id}/owners/${userId}/invitation`);

  ownerPassword = (id: string, userId: string) => this.post<TemporaryPassword>(`clinics/${id}/owners/${userId}/temporary-password`);

  admins = () => this.get<Admin[]>('admins');
  inviteAdmin = (input: { email: string; fullName: string; role: PlatformRole }) => this.post<Invited>('admins', input);
  reinviteAdmin = (id: string) => this.post<Invited>(`admins/${id}/invitation`);
  updateAdmin = (id: string, version: number, role: PlatformRole, enabled: boolean) => this.put(`admins/${id}`, { version, role, enabled });
  resetTwoStep = (id: string) => this.post(`admins/${id}/two-step-reset`);
  signOutAdmin = (id: string) => this.post(`admins/${id}/sign-out`);

  payments = (clinic: string) => this.get<SubscriptionPayment[]>(`clinics/${clinic}/payments`);
  addPayment = (key: string, clinic: string, input: SubscriptionPaymentInput) => firstValueFrom(this.http.post<null>(this.url(`clinics/${clinic}/payments`), input, { headers: idempotencyHeaders(key) }));
  channels = (clinic: string) => this.get<Channels>(`clinics/${clinic}/channels`);
  saveChannel = (clinic: string, channel: Channel, input: EmailChannelInput | WhatsappChannelInput) => this.put(`clinics/${clinic}/channels/${channel}`, input);
  testChannel = (clinic: string, channel: Channel, input: { to: string; kind: PatientMessage }) => this.post<ChannelTest>(`clinics/${clinic}/channels/${channel}/test`, input);
  usage = () => this.get<Usage[]>('usage');

  support = (clinic?: string) => this.get<SupportGrant[]>('support', { clinic });
  askSupport = (clinic: string, input: SupportAsk) => this.post<{ id: string }>(`clinics/${clinic}/support`, input);
  answerSupport = (id: string, give: boolean) => this.post(`support/${id}/answer`, { give });
  openSupport = (id: string) => this.post<{ code: string }>(`support/${id}/open`);
  endSupport = (id: string) => this.post(`support/${id}/end`);

  news = () => this.get<Announcement[]>('announcements');
  saveNews = (now: Announcement | null, input: AnnouncementInput) => (now ? this.put(`announcements/${now.id}`, { ...input, version: now.version }) : this.post('announcements', input));
  categories = () => this.get<Category[]>('categories');
  saveCategory = (now: Category | null, code: string, input: CategoryInput) => (now ? this.put(`categories/${now.code}`, { ...input, version: now.version }) : this.post('categories', { ...input, code }));
  medicines = (q: string, cursor?: string) => this.get<MedicinePage>('medicines', { q, cursor });
  saveMedicine = (now: MedicinePage['items'][number] | null, code: string, input: CatalogueMedicineInput) => (now ? this.put(`medicines/${now.code}`, { ...input, version: now.version }) : this.post('medicines', { ...input, code }));
  siteTemplates = () => this.get<SiteTemplate[]>('site-templates');
  saveSiteTemplate = (now: SiteTemplate | null, code: string, input: SiteTemplateInput) => (now ? this.put(`site-templates/${now.code}`, { ...input, version: now.version }) : this.post('site-templates', { ...input, code }));
  website = (clinic: string) => this.get<ClinicSiteData>(`clinics/${clinic}/website`);
  saveWebsite = (clinic: string, version: number, site: SiteSettings) => this.put(`clinics/${clinic}/website`, { version, ...site });
  addSitePicture = (clinic: string, file: File) => firstValueFrom(this.http.post<{ id: string }>(`${API_BASE}/platform/clinics/${clinic}/site-pictures`, file, { headers: { 'content-type': 'application/octet-stream' } }));
  sitePicture = (clinic: string, id: string) => firstValueFrom(this.http.get(`${API_BASE}/platform/clinics/${clinic}/site-pictures/${id}`, { responseType: 'blob' }));
  describeSitePicture = (clinic: string, id: string, alt: string) => this.put(`clinics/${clinic}/site-pictures/${id}`, { alt });
  removeSitePicture = (clinic: string, id: string) => firstValueFrom(this.http.delete(`${API_BASE}/platform/clinics/${clinic}/site-pictures/${id}`));
  /** The browser keeps a website for a minute: whoever changed it sees the new one at once. */
  refreshSite = (slug: string) => fetch(`${API_BASE}/public/clinics/${slug}`, { cache: 'reload' }).catch(() => undefined);
  giveSite = (clinic: string, version: number, template: string | null) => this.put(`clinics/${clinic}/site`, { version, template });
  operations = () => this.get<Operations>('operations');

  backup = (clinic: string) => this.get<Backup>(`clinics/${clinic}/backup`);
  startBackup = (clinic: string) => this.post(`clinics/${clinic}/backup`);
  openBackup = (clinic: string, proof: Proof) => this.post<Download>(`clinics/${clinic}/backup/download`, proof);
  deleteClinic = (clinic: string, input: ClinicDelete) => this.post(`clinics/${clinic}/delete`, input);
  deleteDemo = (clinic: string) => this.post(`clinics/${clinic}/delete-demo`);

  audit = (clinic?: string, cursor?: string) => this.get<AuditList>('audit', { clinic, cursor });
}

export const meLoaded: CanActivateFn = async () => {
  await inject(PlatformApi).loadMe();
  return true;
};
