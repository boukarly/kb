import { createHash } from 'node:crypto';

import { query, queryOne, type Row } from './db.js';
import {
  extensionOf,
  extractDocument,
  isAllowedExtension,
  MAX_FILE_BYTES,
  type ChunkRow,
} from './extract.js';

/** Accès au stockage de fichiers, injecté pour pouvoir tester sans Vercel Blob. */
export type BlobIO = {
  read(pathname: string): Promise<Uint8Array | null>;
  remove(pathname: string): Promise<void>;
};

export const PUBLIC_COLUMNS = `id, owner_id, title, original_filename, mime_type, extension,
  size_bytes::int as size_bytes, checksum_sha256, status, progress, current_stage, page_count, chunk_count,
  language, error_code, error_message, metadata, created_at, updated_at`;

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

export type IngestResult =
  | { ok: true; document: Row }
  | { ok: false; status: number; error: string; documentId?: string };

export async function listDocuments(ownerId: string) {
  return query(
    `select ${PUBLIC_COLUMNS} from documents where owner_id = $1 order by created_at desc`,
    [ownerId],
  );
}

async function insertChunks(documentId: string, ownerId: string, rows: ChunkRow[]) {
  for (let index = 0; index < rows.length; index += 200) {
    await query(
      `insert into document_chunks
         (document_id, owner_id, chunk_index, content, heading, page_start, page_end, token_count)
       select $1::uuid, $2::uuid, t.chunk_index, t.content, t.heading,
              t.page_start, t.page_end, t.token_count
         from jsonb_to_recordset($3::jsonb) as t(
           chunk_index int, content text, heading text,
           page_start int, page_end int, token_count int)`,
      [documentId, ownerId, JSON.stringify(rows.slice(index, index + 200))],
    );
  }
}

/**
 * Enregistre un fichier déjà envoyé dans le stockage (upload direct navigateur → Blob),
 * en extrait le texte et indexe les passages.
 */
export async function ingestDocument(
  userId: string,
  pathname: string,
  io: BlobIO,
): Promise<IngestResult> {
  const segments = pathname.split('/');
  const filename = segments[segments.length - 1] || '';
  const extension = extensionOf(filename);

  if (segments[0] !== userId || segments.length < 3 || !filename) {
    return { ok: false, status: 403, error: 'Chemin de fichier non autorisé.' };
  }
  if (!isAllowedExtension(extension)) {
    await io.remove(pathname).catch(() => undefined);
    return { ok: false, status: 415, error: `${filename} : format non pris en charge (PDF, DOCX, TXT, MD).` };
  }

  let bytes: Uint8Array | null;
  try {
    bytes = await io.read(pathname);
  } catch (error) {
    await io.remove(pathname).catch(() => undefined);
    return {
      ok: false,
      status: 413,
      error: error instanceof Error ? error.message : 'Lecture du fichier impossible.',
    };
  }
  if (!bytes) return { ok: false, status: 404, error: 'Fichier introuvable dans le stockage.' };
  if (bytes.byteLength > MAX_FILE_BYTES) {
    await io.remove(pathname).catch(() => undefined);
    return { ok: false, status: 413, error: `${filename} dépasse 10 Mo.` };
  }

  const checksum = createHash('sha256').update(bytes).digest('hex');
  const duplicate = await queryOne(
    'select id from documents where owner_id = $1 and checksum_sha256 = $2',
    [userId, checksum],
  );
  if (duplicate) {
    await io.remove(pathname).catch(() => undefined);
    return {
      ok: false,
      status: 409,
      error: `${filename} est déjà dans la bibliothèque.`,
      documentId: duplicate.id,
    };
  }

  const inserted = await queryOne(
    `insert into documents
       (owner_id, title, original_filename, mime_type, extension, size_bytes,
        blob_pathname, checksum_sha256, status, progress, current_stage, metadata)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'extracting', 20, 'Extraction du texte',
             '{"uploaded_from":"web"}'::jsonb)
     returning id`,
    [
      userId,
      filename.replace(/\.[^.]+$/, ''),
      filename,
      MIME_BY_EXTENSION[extension],
      extension,
      bytes.byteLength,
      pathname,
      checksum,
    ],
  );
  const documentId = inserted!.id as string;

  try {
    const extraction = await extractDocument(extension, bytes);
    await insertChunks(documentId, userId, extraction.chunks);
    const document = await queryOne(
      `update documents
          set status = 'ready', progress = 100, current_stage = 'Prêt',
              page_count = $2, chunk_count = $3, error_code = null, error_message = null,
              metadata = metadata || $4::jsonb, updated_at = now()
        where id = $1
        returning ${PUBLIC_COLUMNS}`,
      [
        documentId,
        extraction.pageCount,
        extraction.chunks.length,
        JSON.stringify({ extractor: extraction.extractor, processed_at: new Date().toISOString() }),
      ],
    );
    await audit(userId, 'document.uploaded', documentId, { filename });
    return { ok: true, document: document! };
  } catch (error) {
    const message = (error instanceof Error ? error.message : 'Traitement impossible.')
      .replace(/\s+/g, ' ')
      .slice(0, 500);
    await query('delete from document_chunks where document_id = $1', [documentId]).catch(
      () => undefined,
    );
    const document = await queryOne(
      `update documents
          set status = 'failed', progress = 0, current_stage = 'Échec du traitement',
              error_code = 'PROCESSING_FAILED', error_message = $2, updated_at = now()
        where id = $1
        returning ${PUBLIC_COLUMNS}`,
      [documentId, message],
    );
    await audit(userId, 'document.processing_failed', documentId, { filename, error: message });
    return { ok: true, document: document! };
  }
}

export async function removeDocument(userId: string, documentId: string, io: BlobIO) {
  const row = await queryOne(
    'delete from documents where id = $1 and owner_id = $2 returning blob_pathname',
    [documentId, userId],
  );
  if (!row) return { ok: false as const, status: 404, error: 'Document introuvable.' };

  // Les passages partent en cascade. Un fichier orphelin ne bloque pas la suppression.
  let storageWarning: string | null = null;
  try {
    await io.remove(row.blob_pathname);
  } catch (error) {
    storageWarning =
      error instanceof Error ? error.message : 'Le fichier source n’a pas pu être supprimé.';
  }
  await audit(userId, 'document.deleted', documentId, {});
  return { ok: true as const, storageWarning };
}

export async function audit(
  actorId: string | null,
  action: string,
  resourceId: string | null,
  details: Record<string, unknown>,
  resourceType = 'document',
) {
  try {
    await query(
      `insert into audit_logs (actor_id, action, resource_type, resource_id, details)
       values ($1, $2, $3, $4, $5::jsonb)`,
      [actorId, action, resourceType, resourceId, JSON.stringify(details)],
    );
  } catch {
    // L'audit ne doit jamais empêcher l'opération principale.
  }
}
