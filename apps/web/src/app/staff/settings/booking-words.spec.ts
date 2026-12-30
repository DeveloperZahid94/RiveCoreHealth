import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOOKING_WORDS } from '@rivecore/contracts';
import { BOOKING_DEFAULT } from './booking-words';

it('shows the clinic the texts that patients really read', () => {
  const app = resolve(import.meta.dirname, '../..'), read = (file: string) => readFileSync(resolve(app, file), 'utf8');
  const staff = JSON.parse(read('staff/settings/en.json')), portal = JSON.parse(read('portal/en.json'));
  const code = ['portal/booking/book.page.ts', 'portal/booking/book.page.html', 'portal/person-form.ts'].map(read).join('\n');
  for (const word of BOOKING_WORDS) {
    // word('note', 'portal.…'), or ['time', 'portal.…'] in a list
    const keys = [...code.matchAll(new RegExp(`'${word}', (?:self\\(\\) \\? )?'(portal\\.[\\w.]+)'`, 'g'))].map((m) => m[1]);
    expect(keys, word).not.toEqual([]);
    expect(keys.map((k) => portal[k]), word).toContain(staff[BOOKING_DEFAULT[word]]);
  }
});
