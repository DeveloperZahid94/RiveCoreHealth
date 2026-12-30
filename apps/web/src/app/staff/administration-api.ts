import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { type AccessEntry, API_BASE, type ChangeEntry, type Copy, type Download, type ImportBatch, type ImportInput, type ImportResult, type ImportUndo, type LogKind, type LogQuery, type News, type PackNews, type Proof, type ReviewDecision, type ReviewList, type ReviewStatus, type SupportRequest, type SupportTicket, type TicketInput, type TicketList } from '@rivecore/contracts';
import { idempotencyHeaders } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

export type LogEntry = { changes: ChangeEntry; records: AccessEntry };
export interface LogPage<K extends LogKind> { items: LogEntry[K][]; nextCursor: string | null }
export type LogFilter = Omit<LogQuery, 'log' | 'cursor'>;

/** What the people who run the clinic use: activity, support access, copies of the data, news. */
@Injectable({ providedIn: 'root' })
export class AdministrationApi {
  private readonly http = inject(HttpClient);
  private url = (path: string) => `${API_BASE}/staff/${path}`;
  private get = <T>(path: string) => firstValueFrom(this.http.get<T>(this.url(path)));
  private post = <T = null>(path: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(this.url(path), body));

  log = <K extends LogKind>(log: K, filter: LogFilter, cursor: string | null) => this.post<LogPage<K>>('logs/search', { ...filter, log, cursor });
  /** The same rows for a file. The server remembers who asked. */
  exportLog = <K extends LogKind>(log: K, filter: LogFilter) => this.post<LogPage<K>>('logs/export', { ...filter, log });
  people = () => this.get<{ id: string; name: string }[]>('logs/people');

  support = () => this.get<SupportRequest[]>('support');
  answerSupport = (id: string, answer: 'give' | 'refuse' | 'end') => this.post(`support/${id}/answer`, { answer });

  /** Without the solved ones, unless asked for. */
  tickets = (all: boolean, offset: number) => this.get<TicketList>(`tickets?all=${all}&offset=${offset}`);
  ticket = (id: string) => this.get<SupportTicket>(`tickets/${id}`);
  addTicket = (key: string, input: TicketInput) => firstValueFrom(this.http.post<{ id: string }>(this.url('tickets'), input, { headers: idempotencyHeaders(key) }));
  replyTicket = (id: string, body: string, solved: boolean) => this.post(`tickets/${id}/messages`, { body, solved });

  reviews = (status: ReviewStatus | null, offset: number) => this.get<ReviewList>(`reviews?offset=${offset}${status ? `&status=${status}` : ''}`);
  decideReview = (id: string, input: ReviewDecision) => firstValueFrom(this.http.put<null>(this.url(`reviews/${id}`), input));

  copies = () => this.get<Copy[]>('copies');
  /** null: everything the clinic has. */
  askCopy = (patientId: string | null, proof: Proof) => this.post<{ id: string }>('copies', { patientId, ...proof });
  openCopy = (id: string, proof: Proof) => this.post<Download>(`copies/${id}/download`, proof);

  imports = () => this.get<ImportBatch[]>('imports');
  /** Without a key it is only a review. */
  import = (input: ImportInput) => this.post<ImportResult>('imports', input);
  undoImport = (id: string) => this.post<ImportUndo>(`imports/${id}/undo`);

  news = () => this.get<News[]>('news');
  packNews = () => this.get<PackNews[]>('pack-news');
  adopt = (names: string[]) => this.post<{ added: number }>('pack-news', { names });
}
