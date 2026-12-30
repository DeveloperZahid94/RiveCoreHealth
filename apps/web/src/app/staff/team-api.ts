import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  API_BASE, type AttendanceCheck, type AttendanceNow, type AttendanceReport, type Holiday, type LeaveAnswer, type LeaveInput, type LeaveList, type LeaveTypeInput, type MyAttendance, type PayExtraInput, type PayInput, type Payroll, type Payslip, type PayslipLine,
  type TeamList, type TeamMonths, type TeamPerson, type TeamToday, type WorkInput,
} from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';
import type { Period } from './billing-api';

/** Attendance, leave and salaries (docs 1.7: AT, LV, PY). What a person may see and do is decided by the database. Months are "2027-03". */
@Injectable({ providedIn: 'root' })
export class TeamApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string, params: Record<string, string | number> = {}) => firstValueFrom(this.http.get<T>(this.url(path), { params }));
  private post = <T = null>(path: string, body: unknown = {}, key?: string) => firstValueFrom(this.http.post<T>(this.url(path), body, key ? { headers: idempotencyHeaders(key) } : {}));
  private put = (path: string, body: unknown) => firstValueFrom(this.http.put<null>(this.url(path), body));
  private delete = (path: string) => firstValueFrom(this.http.delete<null>(this.url(path)));

  now = () => this.get<AttendanceNow>('my/attendance');
  check = (way: 'in' | 'out', data: AttendanceCheck) => this.post<AttendanceNow>(`my/attendance/${way}`, data);
  mine = (month: string) => this.get<MyAttendance>('my/month', { month });
  askLeave = (data: LeaveInput) => this.post<{ id: string }>('my/leave', data);
  withdrawLeave = (id: string) => this.delete(`my/leave/${id}`);
  payslips = () => this.get<PayslipLine[]>('my/payslips');
  payslip = (id: string) => this.get<Payslip>(`payslips/${id}`);

  team = () => this.get<TeamList>('team');
  day = (branch: string, day: string) => this.get<TeamToday>(`branches/${branch}/attendance/day`, { day });
  month = (branch: string, month: string) => this.get<TeamMonths>(`branches/${branch}/attendance/month`, { month });
  report = ({ from, to, branchId, personId }: Period) => this.get<AttendanceReport>('reports/attendance', { from, to, ...(branchId ? { branchId } : {}), ...(personId ? { personId } : {}) });
  person = (id: string, month: string) => this.get<TeamPerson>(`team/${id}`, { month });
  savePerson = (id: string, data: WorkInput) => this.put(`team/${id}`, data);
  addShift = (data: { userId: string; day: string; in: string; out: string; reason: string }) => this.post('shifts', data);
  saveShift = (id: string, data: { version: number; in: string; out: string; reason: string }) => this.put(`shifts/${id}`, data);
  /** Without a reason the day counts again. */
  rejectDay = (person: string, day: string, reason: string | null) => this.put(`team/${person}/rejected`, { day, reason });
  cancelShift = (id: string, version: number, reason: string) => this.post(`shifts/${id}/cancel`, { version, reason });
  setPlace = (branch: string, place: { lat: number; lng: number; radius: number } | null) => this.put(`branches/${branch}/place`, { place });

  holidays = (year: number) => this.get<Holiday[]>('holidays', { year });
  setHoliday = (day: string, name: string, branchIds: string[]) => this.put(`holidays/${day}`, { name, branchIds });
  leave = (branch: string, year: number) => this.get<LeaveList>(`branches/${branch}/leave`, { year });
  addLeave = (user: string, data: LeaveInput) => this.post(`team/${user}/leave`, data);
  answerLeave = (id: string, data: LeaveAnswer) => this.post(`leave/${id}/answer`, data);
  saveLeaveType = (id: string | null, version: number, data: LeaveTypeInput) => (id ? this.put(`leave-types/${id}`, { version, ...data }) : this.post('leave-types', data));
  setAllowance = (user: string, typeId: string, year: number, days: number | null) => this.put(`team/${user}/allowance`, { typeId, year, days });

  payroll = (branch: string, month: string) => this.get<Payroll>(`branches/${branch}/payroll`, { month });
  approve = (branch: string, month: string) => this.post(`branches/${branch}/payroll`, { month });
  payOut = (run: string, version: number, day: string, methodId: string) => this.post(`payroll/${run}/pay`, { version, day, methodId });
  reopen = (run: string, version: number, reason: string) => this.post(`payroll/${run}/reopen`, { version, reason });
  savePay = (user: string, data: PayInput) => this.put(`team/${user}/pay`, data);
  addExtra = (key: string, data: PayExtraInput) => this.post('pay-extras', data, key);
  cancelExtra = (id: string) => this.delete(`pay-extras/${id}`);
}
