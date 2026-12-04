import { query, queryOne, type Row } from './db.js';
import { ownerEmail } from './http.js';

let cachedOwnerId: string | null = null;

/** Utilisateur unique de la base de connaissance (celui de OWNER_EMAIL). */
export async function getOwnerId(): Promise<string | null> {
  if (cachedOwnerId) return cachedOwnerId;
  const email = ownerEmail();
  if (!email) return null;
  const row = await queryOne('select id from users where lower(email) = $1', [email]);
  cachedOwnerId = row?.id ?? null;
  return cachedOwnerId;
}

export function resetOwnerCache() {
  cachedOwnerId = null;
}

/** Termes sûrs pour une requête OR (lettres/chiffres uniquement, pas d'opérateurs). */
export function orQueryFrom(text: string): string | null {
  const terms = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 12);
  return terms.length > 1 ? terms.join(' | ') : null;
}

const SEARCH_SELECT = `
  select c.id as chunk_id, c.document_id, c.heading, c.page_start, c.page_end,
         c.content, d.title as document_title, d.original_filename,
         ts_rank_cd(c.search_vector, q.query)::float8 as rank
    from document_chunks c
    join documents d on d.id = c.document_id,
         lateral (select %QUERY% as query) q
   where c.owner_id = $2 and c.search_vector @@ q.query
   order by rank desc, c.chunk_index asc
   limit $3`;

export async function searchChunks(ownerId: string, text: string, limit: number): Promise<Row[]> {
  const strict = await query(
    SEARCH_SELECT.replace('%QUERY%', "websearch_to_tsquery('simple', $1)"),
    [text, ownerId, limit],
  );
  if (strict.length) return strict;

  // Les requêtes en langage naturel contiennent souvent un mot absent du texte :
  // on retombe alors sur une recherche « au moins un terme ».
  const loose = orQueryFrom(text);
  if (!loose) return [];
  return query(SEARCH_SELECT.replace('%QUERY%', "to_tsquery('simple', $1)"), [
    loose,
    ownerId,
    limit,
  ]);
}

export async function listLibraryDocuments(
  ownerId: string,
  options: { query?: string; status?: string; limit: number },
) {
  const params: unknown[] = [ownerId];
  const where = ['owner_id = $1'];
  if (options.status) {
    params.push(options.status);
    where.push(`status = $${params.length}`);
  }
  if (options.query) {
    params.push(`%${options.query.replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(title ilike $${params.length} or original_filename ilike $${params.length})`);
  }
  params.push(options.limit);
  return query(
    `select id, title, original_filename, mime_type, extension, size_bytes, status, progress,
            current_stage, page_count, chunk_count, language, metadata, created_at, updated_at
       from documents
      where ${where.join(' and ')}
      order by created_at desc
      limit $${params.length}`,
    params,
  );
}

export async function getLibraryDocument(ownerId: string, id: string) {
  return queryOne(
    `select id, title, original_filename, mime_type, extension, size_bytes, status, progress,
            current_stage, page_count, chunk_count, language, error_message, metadata,
            created_at, updated_at
       from documents where id = $1 and owner_id = $2`,
    [id, ownerId],
  );
}

export async function getDocumentChunks(
  ownerId: string,
  documentId: string,
  offset: number,
  limit: number,
) {
  return query(
    `select id, chunk_index, heading, page_start, page_end, token_count, content, metadata
       from document_chunks
      where document_id = $1 and owner_id = $2
      order by chunk_index asc
      offset $3 limit $4`,
    [documentId, ownerId, offset, limit],
  );
}

export async function getChunk(ownerId: string, id: string) {
  return queryOne(
    `select c.id, c.document_id, c.chunk_index, c.heading, c.page_start, c.page_end,
            c.token_count, c.content, c.metadata,
            d.title as document_title, d.original_filename, d.extension, d.status
       from document_chunks c join documents d on d.id = c.document_id
      where c.id = $1 and c.owner_id = $2`,
    [id, ownerId],
  );
}
