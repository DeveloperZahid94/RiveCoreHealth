import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { API_BASE, type DentalChart, type DentalRecordInput, type PlanDocument, type PlanMove, type Saved, type TreatmentPlanInput } from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

/** Tooth chart and treatment plans. */
@Injectable({ providedIn: 'root' })
export class DentalApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private post = <T = null>(path: string, body: unknown, key?: string) => firstValueFrom(this.http.post<T>(this.url(path), body, key ? { headers: idempotencyHeaders(key) } : {}));

  chart = (patient: string) => firstValueFrom(this.http.get<DentalChart>(this.url(`patients/${patient}/dental`)));
  record = (patient: string, data: DentalRecordInput) => this.post(`patients/${patient}/dental`, data);
  removeRecord = (id: string, branchId: string, reason: string) => this.post(`dental-records/${id}/remove`, { branchId, reason });

  plan = (id: string) => firstValueFrom(this.http.get<PlanDocument>(this.url(`treatment-plans/${id}`)));
  addPlan = (key: string, data: TreatmentPlanInput & { patientId: string; branchId: string }) => this.post<Saved>('treatment-plans', data, key);
  savePlan = (id: string, version: number, data: TreatmentPlanInput) => firstValueFrom(this.http.put<Saved>(this.url(`treatment-plans/${id}`), { ...data, version }));
  /** Answers the plan to go on with: a new one after "revise". */
  movePlan = (id: string, data: PlanMove) => this.post<{ id: string }>(`treatment-plans/${id}/move`, data);
}
