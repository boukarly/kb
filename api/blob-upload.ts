import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';

import { getSessionUser } from './_lib/auth.js';
import { extensionOf, isAllowedExtension, MAX_FILE_BYTES } from './_lib/extract.js';
import { errorResponse, isSameOrigin, json } from './_lib/http.js';

// Délivre un jeton d'upload direct navigateur → Vercel Blob (contourne la limite de 4,5 Mo des fonctions).
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return errorResponse(403, 'Origine refusée.');

  const user = await getSessionUser(request);
  if (!user) return errorResponse(401, 'Authentification requise.');

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return errorResponse(400, 'Requête invalide.');
  }

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const segments = pathname.split('/');
        if (segments[0] !== user.id || segments.length < 3) {
          throw new Error('Chemin de fichier non autorisé.');
        }
        if (!isAllowedExtension(extensionOf(segments[segments.length - 1]))) {
          throw new Error('Format non pris en charge (PDF, DOCX, TXT, MD).');
        }
        return {
          maximumSizeInBytes: MAX_FILE_BYTES,
          addRandomSuffix: false,
          allowOverwrite: false,
        };
      },
    });
    return json(result);
  } catch (error) {
    return errorResponse(400, error instanceof Error ? error.message : 'Upload refusé.');
  }
}
