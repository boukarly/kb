import { issueSignedToken } from '@vercel/blob';
import { handleUploadPresigned, type HandleUploadPresignedBody } from '@vercel/blob/client';

import { getSessionUser } from './_lib/auth.js';
import { extensionOf, isAllowedExtension, MAX_FILE_BYTES } from './_lib/extract.js';
import { errorResponse, isSameOrigin, json } from './_lib/http.js';

// Délivre une URL d'upload signée navigateur → Vercel Blob (contourne la limite de 4,5 Mo des fonctions).
// Le jeton est limité à un seul chemin, en écriture, avec une taille maximale.
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return errorResponse(403, 'Origine refusée.');

  const user = await getSessionUser(request);
  if (!user) return errorResponse(401, 'Authentification requise.');

  let body: HandleUploadPresignedBody;
  try {
    body = (await request.json()) as HandleUploadPresignedBody;
  } catch {
    return errorResponse(400, 'Requête invalide.');
  }

  try {
    const result = await handleUploadPresigned({
      body,
      request,
      getSignedToken: async (pathname) => {
        const segments = pathname.split('/');
        if (segments[0] !== user.id || segments.length < 3) {
          throw new Error('Chemin de fichier non autorisé.');
        }
        if (!isAllowedExtension(extensionOf(segments[segments.length - 1]))) {
          throw new Error('Format non pris en charge (PDF, DOCX, TXT, MD).');
        }
        const token = await issueSignedToken({
          pathname,
          operations: ['put'],
          maximumSizeInBytes: MAX_FILE_BYTES,
          validUntil: Date.now() + 10 * 60 * 1000,
        });
        return { token };
      },
    });
    return json(result);
  } catch (error) {
    return errorResponse(400, error instanceof Error ? error.message : 'Upload refusé.');
  }
}
