/** "Chrome, Windows" from a user-agent string: enough to recognise one's own device. */
export function deviceName(userAgent: string | null): string {
  const first = (names: [RegExp, string][]) => names.find(([r]) => r.test(userAgent ?? ''))?.[1];
  const browser = first([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\/|FxiOS/, 'Firefox'], [/Chrome\/|CriOS/, 'Chrome'], [/Safari\//, 'Safari']]);
  const system = first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/Linux/, 'Linux']]);
  return [browser, system].filter(Boolean).join(', ');
}
