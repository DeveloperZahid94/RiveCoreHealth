/**
 * A table as a file for a spreadsheet. Text that a spreadsheet would run as a formula gets an
 * apostrophe, also after a semicolon, where a European spreadsheet starts a new cell; amounts stay numbers. The mark at the start tells Excel that it is UTF-8.
 */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null) => {
    const raw = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw.replace(/([;\t\r\n]\s*"*)([=+@])/g, "$1'$2");
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
