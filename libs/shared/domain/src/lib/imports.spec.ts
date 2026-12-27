import { toCsv } from './csv';
import { dateOrder, IMPORT_COLUMNS, IMPORT_KINDS, matchColumns, parseCsv, readCell } from './imports';

describe('files from an old system', () => {
  it('reads what spreadsheets write', () => {
    expect(parseCsv('\uFEFFName;Note\r\n"Lopez; Maria";"said ""hi""\nand left"\r\n;\r\nOmar;')).toEqual([
      { row: 1, cells: ['Name', 'Note'] }, { row: 2, cells: ['Lopez; Maria', 'said "hi"\nand left'] }, { row: 4, cells: ['Omar', ''] },
    ]);
    expect(parseCsv('a\tb\n1\t2')[1].cells).toEqual(['1', '2']);
    expect(parseCsv('')).toEqual([]);
  });
  it('reads back what we write, for every template', () => {
    for (const kind of IMPORT_KINDS) {
      const columns = IMPORT_COLUMNS[kind], [head, row] = parseCsv(toCsv([columns.map((c) => c.heading), columns.map((c) => c.example)]));
      expect(matchColumns(kind, head.cells)).toEqual(Object.fromEntries(columns.map((c, i) => [c.key, i])));
      columns.forEach((c, i) => expect(readCell('text', row.cells[i], 'ymd')).toBe(c.example));
    }
  });
  it('finds columns by other names, and ours first', () => {
    expect(matchColumns('patients', ['DOB', 'Patient Name', 'MRN', 'Mobile', 'Gender', 'Colour'])).toEqual({ birthDate: 0, fullName: 1, number: 2, phone: 3, sex: 4 });
    expect(matchColumns('items', ['Item', 'Name'])).toEqual({ name: 1 });
  });
  it('tells the order of dates when only one is possible', () => {
    expect(dateOrder(['01/02/2020', '25/12/1990'])).toBe('dmy');
    expect(dateOrder(['01/02/2020', '12/25/1990'])).toBe('mdy');
    expect(dateOrder(['01/02/2020'])).toBeNull();
    expect(dateOrder(['2020-02-01', '5 May 1990', ''])).toBe('dmy');
    expect(dateOrder(['01/01/2020'])).not.toBeNull(); // the same day either way
    expect(dateOrder(['31/12/2020', '12/31/2020'])).toBeNull();
  });
  it.each([
    ['date', '1/2/1990', 'dmy', '1990-02-01'], ['date', '1/2/1990', 'mdy', '1990-01-02'], ['date', '3-May-85', 'mdy', '1985-05-03'], ['date', 'May 3, 1985', 'dmy', '1985-05-03'], ['date', '1990-02-01 00:00:00', 'mdy', '1990-02-01'],
    ['date', '31.02.1990', 'dmy', '31.02.1990'], ['date', 'soon', 'dmy', 'soon'],
    ['number', '$1,234.50', 'dmy', '1234.5'], ['number', '1.234,50', 'dmy', '1234.5'], ['number', '1,234', 'dmy', '1234'], ['number', '0,5', 'dmy', '0.5'], ['number', '12.500', 'dmy', '12.5'], ['number', '100', 'dmy', '100'], ['number', '-3', 'dmy', '-3'], ['number', 'ten', 'dmy', 'ten'],
    ['yes', 'Y', 'dmy', 'yes'], ['yes', 'perhaps', 'dmy', 'perhaps'], ['sex', 'F', 'dmy', 'female'], ['itemKind', 'Drug', 'dmy', 'medicine'], ['text', "'+1 555", 'dmy', '+1 555'], ['text', "'quoted", 'dmy', "'quoted"],
  ] as const)('%s %s (%s) is %s', (type, raw, order, want) => expect(readCell(type, raw, order)).toBe(want));
});
