import { getSessionUser } from './_lib/auth.js';
import { vercelBlobIO } from './_lib/blob.js';
import { ingestDocument, listDocuments, removeDocument } from './_lib/documents.js';
import { errorResponse, isSameOrigin, json } from './_lib/http.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return errorResponse(401, 'Authentification requise.');
  return json({ documents: await listDocuments(user.id) });
}

// Appelé après l'upload direct vers Blob : indexe le fichier (extraction + passages).
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return errorResponse(403, 'Origine refusée.');
  const user = await getSessionUser(request);
  if (!user) return errorResponse(401, 'Authentification requise.');

  let body: { pathname?: unknown };
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, 'Requête invalide.');
  }
  if (typeof body.pathname !== 'string' || !body.pathname) {
    return errorResponse(400, 'Le chemin du fichier est requis.');
  }

  const result = await ingestDocument(user.id, body.pathname, vercelBlobIO);
  if (!result.ok) {
    return errorResponse(result.status, result.error, { documentId: result.documentId });
  }
  return json({ document: result.document }, 201);
}

export async function DELETE(request: Request) {
  if (!isSameOrigin(request)) return errorResponse(403, 'Origine refusée.');
  const user = await getSessionUser(request);
  if (!user) return errorResponse(401, 'Authentification requise.');

  const id = new URL(request.url).searchParams.get('id') || '';
  if (!UUID.test(id)) return errorResponse(400, 'Identifiant invalide.');

  const result = await removeDocument(user.id, id, vercelBlobIO);
  if (!result.ok) return errorResponse(result.status, result.error);
  return json({ ok: true, storageWarning: result.storageWarning });
}
