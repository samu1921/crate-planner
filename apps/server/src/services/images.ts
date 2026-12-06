/** Image types accepted for the club logo, and the check that the bytes really are that type. */

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export const MAX_LOGO_BYTES = 1024 * 1024;

/** The type the bytes actually have, or null. The declared Content-Type alone is not trusted. */
export function sniffImage(data: Buffer): ImageType | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  const head = data.subarray(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart();
  if ((head.startsWith('<svg') || head.startsWith('<?xml') || head.startsWith('<!--')) && /<svg[\s>]/.test(data.toString('utf8', 0, 4096))) return 'image/svg+xml';
  return null;
}
