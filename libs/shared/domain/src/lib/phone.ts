/**
 * A phone number as people write it, as WhatsApp wants it: digits only, with the country in front.
 * `country` ("91") is for numbers written without one. Null when it cannot be a number.
 */
export function internationalPhone(phone: string, country: string): string | null {
  const text = phone.trim().replace(/\(0\)/, ''), digits = text.replace(/\D/g, '');
  const whole = text.startsWith('+') ? digits
    : digits.startsWith('00') ? digits.slice(2)
    : digits.startsWith('0') ? country + digits.replace(/^0+/, '')
    // Already has its country: longer than a number inside it would be.
    : digits.startsWith(country) && digits.length >= country.length + 9 ? digits : country + digits;
  return /^[1-9]\d{7,14}$/.test(whole) ? whole : null;
}
