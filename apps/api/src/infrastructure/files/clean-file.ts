import sharp from 'sharp';
import { AppError } from '../../common/errors';
import { Slots } from '../../common/slots';

export interface CleanFile {
  mime: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: Buffer;
}
const refused = () => new AppError(400, 'file_type', 'Use a PDF, JPEG, PNG or WebP file');

/** Two at once: a large picture takes a few hundred MB while it is drawn again. */
const drawing = new Slots(2);

/**
 * Decides by content, never by name or by what the browser says. Images are drawn again, which
 * drops anything hidden in them and the place where a photo was taken. A PDF is kept as it is.
 */
export async function cleanFile(input: Buffer): Promise<CleanFile> {
  if (input.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', bytes: input };
  const isJpeg = input.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const isPng = input.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = input.subarray(0, 4).toString('latin1') === 'RIFF' && input.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) throw refused();
  try {
    // 60 megapixels: larger than any camera or X-ray here, small enough not to exhaust memory.
    const image = sharp(input, { limitInputPixels: 60_000_000 }).autoOrient();
    // PNG stays lossless; the others at a quality where an X-ray shows no difference.
    return await drawing.run('', async () => {
      if (isPng) return { mime: 'image/png', bytes: await image.png().toBuffer() };
      if (isWebp) return { mime: 'image/webp', bytes: await image.webp({ quality: 95 }).toBuffer() };
      return { mime: 'image/jpeg', bytes: await image.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer() };
    });
  } catch {
    throw new AppError(400, 'file_unreadable', 'This picture could not be read. Try saving it again or taking a new one.');
  }
}
