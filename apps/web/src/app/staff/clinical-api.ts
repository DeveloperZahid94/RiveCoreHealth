import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import {
  type AllergyCheck, API_BASE, type Encounter, type EncounterSave, type EncounterStart, type Favourite, type Icd10, type LetterInput, type Medicine, type MyWork, type PatientVisits, type Preparation, type PreparationInput, type Prescription,
  type PrescriptionDocument, type RxLineInput, type RxReport, type Saved, type Template, type TemplateInput, type VitalsInput,
} from '@rivecore/contracts';
import { firstValueFrom } from 'rxjs';

/** Visits, vitals, templates, prescriptions, medicines. What a person may read and write is decided by the database. */
@Injectable({ providedIn: 'root' })
export class ClinicalApi {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string, params: Record<string, string> = {}) => firstValueFrom(this.http.get<T>(this.url(path), { params }));
  private post = <T = null>(path: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(this.url(path), body));
  private put = <T = Saved>(path: string, body: unknown) => firstValueFrom(this.http.put<T>(this.url(path), body));

  myWork = (branch: string) => this.get<MyWork>(`branches/${branch}/my-work`);
  /** Starts the visit, or finds the one that is there, and opens it. */
  async open(from: EncounterStart): Promise<true> {
    const { id } = await this.post<{ id: string }>('encounters', from);
    await this.router.navigate(['/visits', id]);
    return true;
  }
  visit = (id: string) => this.get<Encounter>(`encounters/${id}`);
  save = (id: string, data: EncounterSave) => this.put<{ version: number }>(`encounters/${id}`, data);
  takeOver = (id: string) => this.post(`encounters/${id}/take-over`);
  discard = (id: string) => this.post(`encounters/${id}/discard`);
  sign = (id: string, version: number) => this.post(`encounters/${id}/sign`, { version });
  addAddendum = (id: string, body: string) => this.post<{ id: string }>(`encounters/${id}/addenda`, { body });
  addLetter = (id: string, data: LetterInput) => this.post<{ id: string }>(`encounters/${id}/letters`, data);
  ofPatient = (id: string) => this.get<PatientVisits>(`patients/${id}/visits`);
  addVitals = (patient: string, branchId: string, values: VitalsInput) => this.post<{ id: string }>(`patients/${patient}/vitals`, { branchId, values });
  /** Of one ticket in the queue: what is asked and measured before the doctor. */
  preparation = (ticket: string) => this.get<Preparation>(`queue/${ticket}/preparation`);
  prepare = (ticket: string, data: PreparationInput) => this.post(`queue/${ticket}/preparation`, data);
  voidVitals = (id: string) => this.post(`vitals/${id}/void`);

  saveRx = (visit: string, data: { version: number | null; note: string | null; items: RxLineInput[] }) => this.put<Prescription>(`encounters/${visit}/prescription`, data);
  issueRx = (id: string, version: number) => this.post<Prescription>(`prescriptions/${id}/issue`, { version });
  cancelRx = (id: string, reason: string) => this.post(`prescriptions/${id}/cancel`, { reason });
  prescription = (id: string) => this.get<PrescriptionDocument>(`prescriptions/${id}`);
  allergies = (patient: string, medicineCode: string | null, name: string) => this.post<AllergyCheck>(`patients/${patient}/allergy-check`, { medicineCode, name });
  report = (q: { from: string; to: string; branchId: string; practitionerId: string }) => this.get<RxReport>('reports/prescriptions', Object.fromEntries(Object.entries(q).filter(([, v]) => v)));

  findMedicines = (text: string) => this.post<Medicine[]>('medicines/search', { text });
  findDiagnoses = (text: string) => this.post<Icd10[]>('diagnoses/search', { text });
  favourites = () => this.get<Favourite[]>('favourites');
  addFavourite = (line: RxLineInput) => this.post<{ id: string }>('favourites', line);
  removeFavourite = (id: string) => firstValueFrom(this.http.delete(this.url(`favourites/${id}`)));

  templates = () => this.get<Template[]>('templates');
  saveTemplate = (id: string | null, data: TemplateInput & { version?: number; archived?: boolean }) => (id ? this.put(`templates/${id}`, data) : this.post<Saved>('templates', data));
  setSignature = (fileId: string | null) => this.put<null>('signature', { fileId });
}
