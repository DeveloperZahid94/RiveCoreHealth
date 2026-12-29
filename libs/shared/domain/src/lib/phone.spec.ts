import { internationalPhone } from './phone';

it.each([
  ['+91 98765 43210', '91', '919876543210'],
  ['98765 43210', '91', '919876543210'],
  ['098765-43210', '91', '919876543210'],
  ['0091 98765 43210', '1', '919876543210'],
  ['919876543210', '91', '919876543210'],
  ['91234 56789', '91', '919123456789'], // a number inside India that starts like its country
  ['+44 (0)20 7946 0958', '91', '442079460958'],
  ['(555) 010-9999', '1', '15550109999'],
  ['call me', '91', null],
  ['12', '91', null],
])('%s in +%s is %s', (written, country, sent) => expect(internationalPhone(written, country)).toBe(sent));
