import { timingSafeEqual } from 'node:crypto';

import type { AuthInfo } from '@modelcontextprotocol/server';
import { createMcpHandler, withMcpAuth } from 'mcp-handler';
import { z } from 'zod';

import { audit } from './_lib/documents.js';
import {
  getChunk,
  getDocumentChunks,
  getLibraryDocument,
  getOwnerId,
  listLibraryDocuments,
  searchChunks,
} from './_lib/library.js';

const DOCUMENT_STATUSES = ['uploaded', 'extracting', 'chunking', 'ready', 'failed'] as const;

const appUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
const staticApiKey = process.env.MCP_STATIC_API_KEY || '';
// Accès sans clé : à n'activer que volontairement (MCP_ALLOW_ANONYMOUS=true).
const allowAnonymous = process.env.MCP_ALLOW_ANONYMOUS === 'true';

function secureEquals(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function crop(value: unknown, maximum = 4_000) {
  const text = typeof value === 'string' ? value : '';
  if (text.length <= maximum) return text;
  return `${text.slice(0, maximum)}\n[… passage tronqué …]`;
}

function jsonResult(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : 'Erreur inattendue.';
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

async function requireOwner() {
  const ownerId = await getOwnerId();
  if (!ownerId) {
    throw new Error('Bibliothèque non initialisée : créez d’abord le compte sur le site.');
  }
  return ownerId;
}

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'search',
      {
        title: 'Rechercher dans la bibliothèque',
        description:
          'Recherche en lecture seule dans les passages indexés de la bibliothèque documentaire. Retourne des extraits avec leurs documents sources.',
        inputSchema: z.object({
          query: z.string().trim().min(2).max(500),
          limit: z.number().int().min(1).max(20).default(8),
        }),
      },
      async ({ query, limit }) => {
        try {
          const ownerId = await requireOwner();
          const rows = await searchChunks(ownerId, query, limit);
          const results = rows.map((row) => ({
            chunkId: row.chunk_id,
            documentId: row.document_id,
            documentTitle: row.document_title ?? null,
            originalFilename: row.original_filename ?? null,
            heading: row.heading ?? null,
            pageStart: row.page_start ?? null,
            pageEnd: row.page_end ?? null,
            content: crop(row.content, 3_500),
          }));
          void audit(ownerId, 'mcp.search', null, { query, resultCount: results.length }, 'mcp');
          return jsonResult({ query, resultCount: results.length, results });
        } catch (error) {
          return errorResult(error);
        }
      },
    );

    server.registerTool(
      'list_documents',
      {
        title: 'Lister les documents',
        description:
          'Liste les documents de la bibliothèque personnelle, avec filtres facultatifs par titre, nom de fichier ou statut.',
        inputSchema: z.object({
          query: z.string().trim().max(200).optional(),
          status: z.enum(DOCUMENT_STATUSES).optional(),
          limit: z.number().int().min(1).max(100).default(30),
        }),
      },
      async ({ query, status, limit }) => {
        try {
          const ownerId = await requireOwner();
          const documents = await listLibraryDocuments(ownerId, { query, status, limit });
          void audit(ownerId, 'mcp.documents.list', null, { query: query ?? null, status: status ?? null }, 'mcp');
          return jsonResult({ count: documents.length, documents });
        } catch (error) {
          return errorResult(error);
        }
      },
    );

    server.registerTool(
      'get_document',
      {
        title: 'Consulter un document',
        description:
          'Retourne les métadonnées d’un document et, sur demande, une tranche de ses passages textuels indexés.',
        inputSchema: z.object({
          documentId: z.string().uuid(),
          includeText: z.boolean().default(true),
          chunkOffset: z.number().int().min(0).max(10_000).default(0),
          chunkLimit: z.number().int().min(1).max(30).default(12),
        }),
      },
      async ({ documentId, includeText, chunkOffset, chunkLimit }) => {
        try {
          const ownerId = await requireOwner();
          const document = await getLibraryDocument(ownerId, documentId);
          if (!document) throw new Error('Document introuvable.');

          const passages: Record<string, unknown>[] = [];
          let textTruncated = false;
          if (includeText) {
            let remaining = 42_000;
            for (const row of await getDocumentChunks(ownerId, documentId, chunkOffset, chunkLimit)) {
              if (remaining <= 0) {
                textTruncated = true;
                break;
              }
              const content = crop(row.content, Math.min(6_000, remaining));
              remaining -= content.length;
              passages.push({ ...row, content });
            }
          }

          void audit(ownerId, 'mcp.document.read', documentId, { chunkOffset, chunkLimit }, 'mcp');
          return jsonResult({
            document,
            passages,
            pagination: {
              offset: chunkOffset,
              limit: chunkLimit,
              returned: passages.length,
              totalChunks: document.chunk_count,
            },
            textTruncated,
          });
        } catch (error) {
          return errorResult(error);
        }
      },
    );

    server.registerTool(
      'fetch_chunk',
      {
        title: 'Lire un passage précis',
        description:
          'Retourne un passage indexé précis avec son document source et ses éventuels numéros de page.',
        inputSchema: z.object({ chunkId: z.string().uuid() }),
      },
      async ({ chunkId }) => {
        try {
          const ownerId = await requireOwner();
          const chunk = await getChunk(ownerId, chunkId);
          if (!chunk) throw new Error('Passage introuvable.');
          void audit(ownerId, 'mcp.chunk.read', chunk.document_id, { chunkId }, 'mcp');
          return jsonResult({
            document: {
              id: chunk.document_id,
              title: chunk.document_title,
              original_filename: chunk.original_filename,
              extension: chunk.extension,
              status: chunk.status,
            },
            chunk: {
              id: chunk.id,
              chunk_index: chunk.chunk_index,
              heading: chunk.heading,
              page_start: chunk.page_start,
              page_end: chunk.page_end,
              token_count: chunk.token_count,
              content: crop(chunk.content, 12_000),
            },
          });
        } catch (error) {
          return errorResult(error);
        }
      },
    );

    server.registerTool(
      'fetch',
      {
        title: 'Récupérer un document ou passage',
        description:
          'Récupère le contenu complet d’un document ou d’un passage par son ID pour analyse et citation ChatGPT.',
        inputSchema: z.object({ id: z.string().trim().min(1) }),
      },
      async ({ id }) => {
        try {
          const ownerId = await requireOwner();
          const origin = appUrl || 'https://kb-liard-sigma.vercel.app';
          const isUuid = z.string().uuid().safeParse(id).success;
          if (!isUuid) throw new Error(`Aucun document ou passage trouvé pour l'ID : ${id}`);

          const document = await getLibraryDocument(ownerId, id);
          if (document) {
            const rows = await getDocumentChunks(ownerId, id, 0, 50);
            void audit(ownerId, 'mcp.fetch.document', id, {}, 'mcp');
            return jsonResult({
              id: document.id,
              title: document.title || document.original_filename,
              text: crop(rows.map((row) => row.content).join('\n\n'), 25_000),
              url: `${origin}/#doc-${document.id}`,
              metadata: {
                filename: document.original_filename,
                extension: document.extension,
                status: document.status,
              },
            });
          }

          const chunk = await getChunk(ownerId, id);
          if (chunk) {
            void audit(ownerId, 'mcp.fetch.chunk', chunk.document_id, { id }, 'mcp');
            return jsonResult({
              id: chunk.id,
              title: chunk.heading || 'Passage documentaire',
              text: crop(chunk.content, 12_000),
              url: `${origin}/#chunk-${chunk.id}`,
              metadata: { documentId: chunk.document_id },
            });
          }

          throw new Error(`Aucun document ou passage trouvé pour l'ID : ${id}`);
        } catch (error) {
          return errorResult(error);
        }
      },
    );
  },
  { serverInfo: { name: 'mansour-knowledge-base', version: '3.0.0' }, verboseLogs: false },
);

async function verifyToken(request: Request, bearerToken?: string): Promise<AuthInfo | undefined> {
  const grant = (clientId: string, method: string): AuthInfo => ({
    token: bearerToken || 'url-key',
    scopes: ['user:read'],
    clientId,
    extra: { authMethod: method },
  });

  if (staticApiKey) {
    // Clé en en-tête Authorization: Bearer … (clients qui le permettent)
    if (bearerToken && secureEquals(bearerToken, staticApiKey)) return grant('api-key', 'bearer');
    // Clé dans l'URL ?key=… (connecteurs sans en-tête personnalisé, ex. ChatGPT « sans authentification »)
    const urlKey = new URL(request.url).searchParams.get('key');
    if (urlKey && secureEquals(urlKey, staticApiKey)) return grant('api-key', 'url-key');
  }

  if (allowAnonymous) return grant('anonymous', 'anonymous');
  return undefined;
}

const authHandler = withMcpAuth(handler, verifyToken, {
  required: true,
  requiredScopes: ['user:read'],
});

function canonicalizeRequest(request: Request) {
  if (!appUrl) return request;
  const inbound = new URL(request.url);
  const canonical = new URL(`${inbound.pathname}${inbound.search}`, `${appUrl}/`);
  if (canonical.origin === inbound.origin) return request;
  return new Request(canonical, request);
}

async function configuredAuthHandler(request: Request) {
  try {
    if (!staticApiKey && !allowAnonymous) {
      return Response.json(
        { error: 'Accès MCP non configuré : définissez MCP_STATIC_API_KEY.' },
        { status: 503 },
      );
    }
    return await authHandler(canonicalizeRequest(request));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Configuration MCP invalide.' },
      { status: 503 },
    );
  }
}

export const GET = configuredAuthHandler;
export const POST = configuredAuthHandler;

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers':
        'Authorization, Content-Type, MCP-Protocol-Version, Last-Event-ID',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Expose-Headers': 'WWW-Authenticate',
      Vary: 'Origin',
    },
  });
}
