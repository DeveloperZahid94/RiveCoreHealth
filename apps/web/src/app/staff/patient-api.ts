import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  API_BASE, type ConsentKind, type DocumentCategory, type HealthKind, type Patient, type PatientDocument, type PatientInput, type PatientLine, type PatientStatus, type Saved,
  type Severity, type TimelineEntry,
} from '@rivecore/contracts';
import { ApiError, I18n } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

export const MAX_FILE_MB = 15;
export const FILE_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';
export const PICTURE_TYPES = 'image/jpeg,image/png,image/webp';

/** Patients and files. What a person may see and do is decided by the database. */
@Injectable({ providedIn: 'root' })
export class PatientApi {
  private readonly http = inject(HttpClient);
  private readonly i18n = inject(I18n);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string) => firstValueFrom(this.http.get<T>(this.url(path)));
  private post = <T = null>(path: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(this.url(path), body));
  private put = <T = null>(path: string, body: unknown) => firstValueFrom(this.http.put<T>(this.url(path), body));

  search = (text: string) => this.post<PatientLine[]>('patients/search', { text });
  duplicates = (data: { fullName: string; birthDate: string; phone: string }) => this.post<PatientLine[]>('patients/duplicates', data);
  register = (data: PatientInput & { branchId: string; duplicateOk: boolean }) => this.post<Saved>('patients', data);
  patient = (id: string) => this.get<Patient>(`patients/${id}`);
  save = (id: string, data: PatientInput & { version: number; status: PatientStatus }) => this.put<Saved>(`patients/${id}`, data);
  timeline = (id: string) => this.get<TimelineEntry[]>(`patients/${id}/timeline`);
  restrict = (id: string, version: number, restricted: boolean, userIds: string[]) => this.put(`patients/${id}/restriction`, { version, restricted, userIds });
  merge = (id: string, intoId: string) => this.post(`patients/${id}/merge`, { intoId });
  unmerge = (id: string) => this.post(`patients/${id}/unmerge`);

  addHealth = (id: string, data: { kind: HealthKind; name: string; detail: string | null; severity: Severity | null }) => this.post<Saved>(`patients/${id}/health`, data);
  saveHealth = (id: string, item: string, data: { version: number; ended: boolean; name: string; detail: string | null; severity: Severity | null }) => this.put<Saved>(`patients/${id}/health/${item}`, data);
  noKnownAllergies = (id: string, none: boolean) => this.put(`patients/${id}/no-known-allergies`, { none });

  documents = (id: string) => this.get<PatientDocument[]>(`patients/${id}/documents`);
  addDocument = (id: string, data: { fileId: string; category: DocumentCategory; title: string; dated: string }) => this.post<{ id: string }>(`patients/${id}/documents`, data);
  archiveDocument = (id: string) => this.post(`documents/${id}/archive`);
  giveConsent = (id: string, data: { kind: ConsentKind; givenOn: string; givenBy: string | null; documentId: string | null }) => this.post(`patients/${id}/consents`, data);
  withdrawConsent = (id: string) => this.post(`consents/${id}/withdraw`);

  setPhoto = (id: string, fileId: string | null) => this.put(`patients/${id}/photo`, { fileId });
  setLogo = (fileId: string | null) => this.put('logo', { fileId });
  /** Returns the id of the stored file. Nothing about the patient travels with it. */
  async upload(file: File): Promise<string> {
    if (file.size > MAX_FILE_MB * 1024 * 1024) throw new ApiError(413, 'payload_too_large', this.i18n.t('staff.file.tooLarge', { mb: MAX_FILE_MB }));
    return (await firstValueFrom(this.http.post<{ id: string }>(this.url('files'), file, { headers: { 'content-type': 'application/octet-stream' } }))).id;
  }
  /** A private file; null when there is none. */
  file = (path: string) => firstValueFrom(this.http.get(this.url(path), { responseType: 'blob' })).then((b) => (b?.size ? b : null));
}
