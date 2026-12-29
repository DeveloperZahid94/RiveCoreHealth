import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { API_BASE, type PatientPortal, type PortalInbox, type PortalLinkAction } from '@rivecore/contracts';
import { firstValueFrom } from 'rxjs';

/** The clinic's side of the patient portal. */
@Injectable({ providedIn: 'root' })
export class PortalDeskApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  inbox = (branch: string) => firstValueFrom(this.http.get<PortalInbox>(this.url(`branches/${branch}/online`)));
  approve = (appointment: string) => firstValueFrom(this.http.post<null>(this.url(`appointments/${appointment}/approve`), {}));
  link = (id: string, action: PortalLinkAction) => firstValueFrom(this.http.post<null>(this.url(`portal-links/${id}`), { action }));
  ofPatient = (id: string) => firstValueFrom(this.http.get<PatientPortal>(this.url(`patients/${id}/portal`)));
  /** "Visible to patient". */
  release = (document: string, released: boolean) => firstValueFrom(this.http.put<null>(this.url(`documents/${document}/released`), { released }));
  setPhoto = (person: string, fileId: string | null) => firstValueFrom(this.http.put<null>(this.url(`people/${person}/photo`), { fileId }));
  openScreen = async (branch: string) => (await firstValueFrom(this.http.post<{ token: string }>(this.url(`branches/${branch}/queue-screen`), {}))).token;
  closeScreen = (branch: string) => firstValueFrom(this.http.delete<null>(this.url(`branches/${branch}/queue-screen`)));
}
