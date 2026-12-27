import { toCsv } from '@rivecore/domain';

export type Table = (string | number | null)[][];

/** Hands the rows to the browser as a file. */
export function saveCsv(name: string, rows: Table): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a');
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
