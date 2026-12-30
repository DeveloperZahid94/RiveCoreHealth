import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  type Added, API_BASE, type Branch, type BranchDetail, type BranchInput, type ExceptionInput, type FirstSignIn, type Invited, type NumberKind, type PaymentKind, type Person, type PersonModule, type PractitionerInput,
  type PractitionerItem, type Role, type RoomKind, type Saved, type Schedule, type Service, type Settings, type SettingsSection, type Setup, type SiteChoice, type SitePicture, type StaffReference,
  type TemporaryPassword,
} from '@rivecore/contracts';
import type { Period } from '@rivecore/ui';
import { firstValueFrom } from 'rxjs';

export interface Access {
  fullName: string;
  roles: Role[];
  branchIds: string[];
  modules: PersonModule[];
}

/** Everything the settings pages read and write. What a person may do is decided by the database. */
@Injectable({ providedIn: 'root' })
export class ClinicApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string) => firstValueFrom(this.http.get<T>(this.url(path)));
  private post = <T = null>(path: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(this.url(path), body));
  private put = <T = null>(path: string, body: unknown) => firstValueFrom(this.http.put<T>(this.url(path), body));
  /** Adds a record, or changes the one with this id. */
  private save = (path: string, id: string | null, body: object) => (id ? this.put<Saved>(`${path}/${id}`, body) : this.post<Saved>(path, body));

  setup = () => this.get<Setup>('setup');
  settings = () => this.get<Settings>('settings');
  saveSettings = (section: SettingsSection, version: number, data: object) => this.put<{ version: number }>(`settings/${section}`, { version, ...data });
  saveCurrency = (version: number, currency: string, confirmed: boolean) => this.put<{ version: number }>('settings/currency', { version, currency, confirmed });
  siteTemplates = () => this.get<SiteChoice>('site-templates');
  sitePictures = () => this.get<SitePicture[]>('site-pictures');
  addSitePicture = (file: File) => firstValueFrom(this.http.post<{ id: string }>(this.url('site-pictures'), file, { headers: { 'content-type': 'application/octet-stream' } }));
  addSiteVideo = (file: File) => firstValueFrom(this.http.post<{ id: string }>(this.url('site-videos'), file, { headers: { 'content-type': 'application/octet-stream' } }));
  addSitePoster = (video: string, picture: Blob) => firstValueFrom(this.http.post(this.url(`site-pictures/${video}/poster`), picture, { headers: { 'content-type': 'application/octet-stream' } }));
  sitePicture = (id: string) => firstValueFrom(this.http.get(this.url(`site-pictures/${id}`), { responseType: 'blob' }));
  describeSitePicture = (id: string, alt: string) => this.put(`site-pictures/${id}`, { alt });
  removeSitePicture = (id: string) => firstValueFrom(this.http.delete(this.url(`site-pictures/${id}`)));
  /** The browser keeps a website for a minute: whoever changed it sees the new one at once. */
  refreshSite = (slug: string) => fetch(`${API_BASE}/public/clinics/${slug}`, { cache: 'reload' }).catch(() => undefined);
  saveNumbers = (kind: NumberKind, data: { prefix: string; digits: number; nextValue: number }) => this.put(`numbers/${kind}`, data);
  saveTax = (id: string | null, data: { version?: number; name: string; rate?: string; archived?: boolean }) => this.save('tax-rates', id, data);
  savePaymentMethod = (id: string | null, data: { version?: number; name: string; kind: PaymentKind; archived?: boolean }) => this.save('payment-methods', id, data);

  branches = () => this.get<Branch[]>('branches');
  branch = (id: string) => this.get<BranchDetail>(`branches/${id}`);
  saveBranch = (id: string | null, data: BranchInput & { version?: number }) => this.save('branches', id, data);
  saveHours = (id: string, version: number, hours: readonly Period[], holidays: BranchDetail['holidays']) => this.put<{ version: number }>(`branches/${id}/hours`, { version, hours, holidays });
  archiveBranch = (id: string, version: number) => this.post(`branches/${id}/archive`, { version });
  saveRoom = (branch: string, id: string | null, data: { version?: number; name: string; kind: RoomKind; archived?: boolean }) => this.save(`branches/${branch}/rooms`, id, data);

  services = () => this.get<Service[]>('services');
  saveService = (id: string | null, data: Omit<Service, 'id' | 'practitioners' | 'version'> & { version?: number; archived?: boolean }) => this.save('services', id, data);

  reference = () => this.get<StaffReference>('staff-reference');
  people = () => this.get<Person[]>('people');
  addPerson = (data: Access & { email: string; firstSignIn: FirstSignIn }) => this.post<Added>('people', data);
  temporaryPassword = (id: string) => this.post<TemporaryPassword>(`people/${id}/temporary-password`);
  savePerson = (id: string, version: number, data: Access) => this.put(`people/${id}`, { version, ...data });
  inviteAgain = (id: string) => this.post<Invited>(`people/${id}/invitation`);
  enable = (id: string, version: number, enabled: boolean) => this.post(`people/${id}/enabled`, { version, enabled });
  deletePerson = (id: string, version: number) => this.post(`people/${id}/delete`, { version });
  resetTwoStep = (id: string) => this.post(`people/${id}/two-step-reset`);
  savePractitioner = (userId: string, data: PractitionerInput) => this.put<Saved>(`people/${userId}/practitioner`, data);

  practitioners = () => this.get<PractitionerItem[]>('practitioners');
  schedule = (id: string) => this.get<Schedule>(`practitioners/${id}/schedule`);
  saveSchedule = (id: string, version: number, branchId: string, week: readonly Period[]) => this.put<{ version: number }>(`practitioners/${id}/schedule`, { version, branchId, week });
  addException = (id: string, data: ExceptionInput) => this.post<{ id: string }>(`practitioners/${id}/exceptions`, data);
  cancelException = (id: string) => this.post(`schedule-exceptions/${id}/cancel`);
}
