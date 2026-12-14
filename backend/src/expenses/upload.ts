import { BadRequestException } from '@nestjs/common';
import type {} from 'multer';

export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

const KINDS = [
  {
    mime: 'application/pdf',
    ext: 'pdf',
    magic: (b: Buffer) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  },
  {
    mime: 'image/png',
    ext: 'png',
    magic: (b: Buffer) =>
      b
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    mime: 'image/jpeg',
    ext: 'jpg',
    magic: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: 'image/webp',
    ext: 'webp',
    magic: (b: Buffer) =>
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
] as const;

/**
 * Checks each upload: at most 5 files, 5 MB each, and an image or PDF by its first
 * bytes (the browser's Content-Type is only a hint and can be faked).
 * Multer already stops a file over 5 MB; this also covers the count and the type.
 */
export function checkUploads(files: Express.Multer.File[] | undefined) {
  const list = files ?? [];
  if (list.length > MAX_FILES)
    throw new BadRequestException(`Attach at most ${MAX_FILES} files`);
  return list.map((f) => {
    if (f.size > MAX_FILE_BYTES)
      throw new BadRequestException(`${f.originalname} is larger than 5 MB`);
    const kind = KINDS.find((k) => k.magic(f.buffer));
    if (!kind)
      throw new BadRequestException(
        `${f.originalname} is not a PDF, PNG, JPG or WEBP file`,
      );
    return {
      buffer: f.buffer,
      name: f.originalname.slice(0, 200),
      mime: kind.mime,
      ext: kind.ext,
      size: f.size,
    };
  });
}
