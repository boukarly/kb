import { del, get } from '@vercel/blob';

import type { BlobIO } from './documents.js';
import { MAX_FILE_BYTES } from './extract.js';

/** Stockage réel : Vercel Blob en accès privé (jamais d'URL publique). */
export const vercelBlobIO: BlobIO = {
  async read(pathname) {
    const result = await get(pathname, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;

    const reader = result.stream.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new Error('Le fichier dépasse 10 Mo.');
      }
      parts.push(value);
    }

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return bytes;
  },

  async remove(pathname) {
    await del(pathname);
  },
};
