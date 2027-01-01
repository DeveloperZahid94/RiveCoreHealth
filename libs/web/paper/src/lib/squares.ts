import { create } from 'qrcode';

/**
 * The only door to the library for QR codes; `poster.ts` loads this file when a code is drawn.
 * The library is CommonJS. Loaded with `import('qrcode')` directly, its functions are missing in the production build.
 */
export const squares = (address: string) => create(address, { errorCorrectionLevel: 'Q' }).modules;
