import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';

import { PGlite } from '@electric-sql/pglite';
import { strToU8, zipSync } from 'fflate';

process.env.AUTH_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.OWNER_EMAIL = 'owner@example.com';

const { setQueryImplementation, query } = await import('../api/_lib/db.js');
const { ingestDocument, removeDocument, listDocuments } = await import('../api/_lib/documents.js');
const { searchChunks, orQueryFrom, getOwnerId, resetOwnerCache } = await import('../api/_lib/library.js');
const { getSessionUser, MAX_FAILED_ATTEMPTS } = await import('../api/_lib/auth.js');
const authRoute = await import('../api/auth/[...auth].js');
const register = await import('../api/register.js');
const documentsRoute = await import('../api/documents.js');
const mcpLinkRoute = await import('../api/mcp-link.js');

const BASE = 'https://kb.test';
const PASSWORD = 'correct horse battery';

/** PDF minimal mais valide (offsets xref corrects), une chaîne par page. */
function makePdf(pages: string[]): Uint8Array {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((text, i) => {
    const pageId = 4 + i * 2;
    const stream = `BT /F1 12 Tf 50 700 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageId + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

function makeDocx(paragraphs: string[]): Uint8Array {
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('');
  return zipSync({
    'word/document.xml': strToU8(
      `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${body}</w:body></w:document>`,
    ),
  });
}

function fakeBlobs(files: Record<string, Uint8Array>) {
  const removed: string[] = [];
  return {
    removed,
    io: {
      async read(pathname: string) {
        return files[pathname] ?? null;
      },
      async remove(pathname: string) {
        removed.push(pathname);
        delete files[pathname];
      },
    },
  };
}

function cookiesFrom(response: Response, jar: Map<string, string>) {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';');
    const index = pair.indexOf('=');
    const name = pair.slice(0, index);
    const value = pair.slice(index + 1);
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
}
const cookieHeader = (jar: Map<string, string>) =>
  [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

async function login(email: string, password: string, jar = new Map<string, string>()) {
  const csrfResponse = await authRoute.GET(new Request(`${BASE}/api/auth/csrf`));
  cookiesFrom(csrfResponse, jar);
  const { csrfToken } = (await csrfResponse.json()) as { csrfToken: string };

  const response = await authRoute.POST(
    new Request(`${BASE}/api/auth/callback/credentials`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-auth-return-redirect': '1',
        cookie: cookieHeader(jar),
      },
      body: new URLSearchParams({ csrfToken, email, password, callbackUrl: `${BASE}/` }),
    }),
  );
  cookiesFrom(response, jar);
  const { url } = (await response.json()) as { url: string };
  return { jar, error: new URL(url).searchParams.get('error') };
}

let pg: PGlite;
let userId = '';

before(async () => {
  pg = new PGlite();
  setQueryImplementation(async (text, params) => (await pg.query(text, params as any[])).rows as any);
  await pg.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
});
after(async () => {
  await pg.close();
});

describe('schéma', () => {
  it('se découpe en instructions que le script de migration peut rejouer une à une', async () => {
    const { splitStatements } = await import('../scripts/migrate.mjs');
    const statements = splitStatements(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    assert.equal(statements.length, 12);
    const fresh = new PGlite();
    for (const statement of statements) await fresh.query(statement);
    const tables = await fresh.query("select table_name from information_schema.tables where table_schema = 'public' order by 1");
    assert.deepEqual(
      tables.rows.map((r: any) => r.table_name),
      ['audit_logs', 'document_chunks', 'documents', 'users'],
    );
    await fresh.close();
  });

  it('est idempotent (rejouable à chaque déploiement)', async () => {
    await pg.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  });
});

describe('création de compte', () => {
  it('est ouverte uniquement tant qu’aucun compte n’existe', async () => {
    const open = await (await register.GET()).json();
    assert.deepEqual(open, { open: true });
  });

  it('refuse un autre email, un mot de passe court et une origine étrangère', async () => {
    const post = (body: object, origin = BASE) =>
      register.POST(
        new Request(`${BASE}/api/register`, {
          method: 'POST',
          headers: { origin, host: 'kb.test', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
    assert.equal((await post({ email: 'intrus@example.com', password: PASSWORD })).status, 403);
    assert.equal((await post({ email: 'owner@example.com', password: 'court' })).status, 400);
    assert.equal((await post({ email: 'owner@example.com', password: PASSWORD }, 'https://evil.test')).status, 403);
  });

  it('crée le compte propriétaire, une seule fois', async () => {
    const post = () =>
      register.POST(
        new Request(`${BASE}/api/register`, {
          method: 'POST',
          headers: { origin: BASE, host: 'kb.test', 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'Owner@Example.com', password: PASSWORD }),
        }),
      );
    assert.equal((await post()).status, 201);
    assert.equal((await post()).status, 403);
    assert.deepEqual(await (await register.GET()).json(), { open: false });
    const rows = await query('select id, password_hash from users');
    assert.equal(rows.length, 1);
    assert.ok(rows[0].password_hash.startsWith('$2'), 'mot de passe haché');
    assert.ok(!rows[0].password_hash.includes(PASSWORD));
    userId = rows[0].id;
  });
});

describe('connexion Auth.js', () => {
  it('connecte avec les bons identifiants et expose la session', async () => {
    const { jar, error } = await login('owner@example.com', PASSWORD);
    assert.equal(error, null);
    const user = await getSessionUser(new Request(`${BASE}/api/documents`, { headers: { cookie: cookieHeader(jar) } }));
    assert.equal(user?.id, userId);
    assert.equal(user?.email, 'owner@example.com');
  });

  it('refuse un mauvais mot de passe et ne crée pas de session', async () => {
    const { jar, error } = await login('owner@example.com', 'mauvais-mot-de-passe');
    assert.equal(error, 'CredentialsSignin');
    const user = await getSessionUser(new Request(`${BASE}/x`, { headers: { cookie: cookieHeader(jar) } }));
    assert.equal(user, null);
  });

  it('refuse un email inconnu', async () => {
    assert.equal((await login('inconnu@example.com', PASSWORD)).error, 'CredentialsSignin');
  });

  it('verrouille le compte après trop d’échecs, même avec le bon mot de passe', async () => {
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) await login('owner@example.com', 'x'.repeat(12));
    assert.equal((await login('owner@example.com', PASSWORD)).error, 'CredentialsSignin');
    await query('update users set failed_attempts = 0, locked_until = null');
    assert.equal((await login('owner@example.com', PASSWORD)).error, null);
  });

  it('protège les routes documents sans session', async () => {
    assert.equal((await documentsRoute.GET(new Request(`${BASE}/api/documents`))).status, 401);
    const del = await documentsRoute.DELETE(
      new Request(`${BASE}/api/documents?id=x`, { method: 'DELETE', headers: { origin: BASE, host: 'kb.test' } }),
    );
    assert.equal(del.status, 401);
  });

  it('liste les documents de la session connectée', async () => {
    const { jar } = await login('owner@example.com', PASSWORD);
    const response = await documentsRoute.GET(
      new Request(`${BASE}/api/documents`, { headers: { cookie: cookieHeader(jar) } }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { documents: [] });
  });
});

describe('lien MCP', () => {
  it('est réservé au propriétaire connecté', async () => {
    process.env.MCP_STATIC_API_KEY = 'cle-de-test+secrete/1';
    assert.equal((await mcpLinkRoute.GET(new Request(`${BASE}/api/mcp-link`))).status, 401);
  });

  it('donne le lien complet avec la clé encodée', async () => {
    const { jar } = await login('owner@example.com', PASSWORD);
    const response = await mcpLinkRoute.GET(
      new Request(`${BASE}/api/mcp-link`, { headers: { cookie: cookieHeader(jar) } }),
    );
    assert.equal(response.status, 200);
    const { url } = (await response.json()) as { url: string };
    assert.equal(url, `${BASE}/api/mcp?key=cle-de-test%2Bsecrete%2F1`);
    assert.equal(new URL(url).searchParams.get('key'), 'cle-de-test+secrete/1');
  });

  it('répond 404 si la clé n’est pas configurée', async () => {
    delete process.env.MCP_STATIC_API_KEY;
    const { jar } = await login('owner@example.com', PASSWORD);
    const response = await mcpLinkRoute.GET(
      new Request(`${BASE}/api/mcp-link`, { headers: { cookie: cookieHeader(jar) } }),
    );
    assert.equal(response.status, 404);
  });
});

describe('ingestion', () => {
  const pathOf = (name: string) => `${userId}/00000000-0000-4000-8000-000000000001/${name}`;

  it('indexe un PDF page par page', async () => {
    const files = { [pathOf('code.pdf')]: makePdf(['Impot sur les societes taux 25 pourcent', 'TVA taux normal 16 pourcent']) };
    const { io } = fakeBlobs(files);
    const result = await ingestDocument(userId, pathOf('code.pdf'), io);
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.document.status, 'ready');
    assert.equal(result.document.page_count, 2);
    assert.equal(result.document.chunk_count, 2);
    assert.equal(typeof result.document.size_bytes, 'number');
    const pages = await query('select page_start, content from document_chunks order by chunk_index');
    assert.deepEqual(pages.map((p) => p.page_start), [1, 2]);
    assert.match(pages[0].content, /Impot sur les societes/);
  });

  it('indexe un DOCX', async () => {
    const files = { [pathOf('livre.docx')]: makeDocx(['Mohamed Ould Bilal Messoud', 'Plan INSAF cohésion sociale']) };
    const result = await ingestDocument(userId, pathOf('livre.docx'), fakeBlobs(files).io);
    assert.ok(result.ok && result.document.status === 'ready' && result.document.chunk_count >= 1);
  });

  it('indexe TXT et MD', async () => {
    const files = {
      [pathOf('notes.txt')]: strToU8('Réunion budget\n\nAction : relancer le fournisseur'),
      [pathOf('lisez.md')]: strToU8('# Titre du guide\n\nContenu du guide utilisateur'),
    };
    const { io } = fakeBlobs(files);
    for (const name of ['notes.txt', 'lisez.md']) {
      const result = await ingestDocument(userId, pathOf(name), io);
      assert.ok(result.ok && result.document.status === 'ready', name);
    }
    const heading = await query("select heading from document_chunks where content like 'Contenu du guide%' or heading = 'Titre du guide'");
    assert.ok(heading.length >= 1);
  });

  it('rejette un doublon sans créer de document et supprime le fichier en trop', async () => {
    const bytes = strToU8('Réunion budget\n\nAction : relancer le fournisseur');
    const files = { [pathOf('copie.txt')]: bytes };
    const { io, removed } = fakeBlobs(files);
    const result = await ingestDocument(userId, pathOf('copie.txt'), io);
    assert.ok(!result.ok && result.status === 409);
    assert.deepEqual(removed, [pathOf('copie.txt')]);
  });

  it('marque en échec un PDF corrompu, sans laisser de passages', async () => {
    const files = { [pathOf('casse.pdf')]: strToU8('%PDF-1.4 ceci n’est pas un vrai pdf') };
    const result = await ingestDocument(userId, pathOf('casse.pdf'), fakeBlobs(files).io);
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.document.status, 'failed');
    assert.ok(result.document.error_message);
    const left = await query('select 1 from document_chunks where document_id = $1', [result.document.id]);
    assert.equal(left.length, 0);
  });

  it('refuse un chemin appartenant à un autre utilisateur ou un format inconnu', async () => {
    const other = '11111111-1111-4111-8111-111111111111/abc/x.pdf';
    const denied = await ingestDocument(userId, other, fakeBlobs({}).io);
    assert.ok(!denied.ok && denied.status === 403);

    const exe = { [pathOf('virus.exe')]: strToU8('MZ') };
    const bad = fakeBlobs(exe);
    const refused = await ingestDocument(userId, pathOf('virus.exe'), bad.io);
    assert.ok(!refused.ok && refused.status === 415);
    assert.deepEqual(bad.removed, [pathOf('virus.exe')]);
  });

  it('retourne 404 si le fichier n’existe pas dans le stockage', async () => {
    const result = await ingestDocument(userId, pathOf('absent.pdf'), fakeBlobs({}).io);
    assert.ok(!result.ok && result.status === 404);
  });
});

describe('recherche', () => {
  it('trouve des passages et attribue la bonne source', async () => {
    const rows = await searchChunks(userId, 'impot societes', 5);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].original_filename, 'code.pdf');
    assert.equal(rows[0].page_start, 1);
  });

  it('gère les accents français dans le texte indexé', async () => {
    const rows = await searchChunks(userId, 'réunion budget', 5);
    assert.ok(rows.some((row) => row.original_filename === 'notes.txt'));
  });

  it('retombe sur une recherche « au moins un terme » pour une question en langage naturel', async () => {
    assert.equal((await searchChunks(userId, 'quel est le taux de TVA normal appliqué en Mauritanie', 5)).length > 0, true);
    assert.equal((await searchChunks(userId, 'zzzinconnu qqqinconnu', 5)).length, 0);
  });

  it('ne laisse pas passer d’injection par la requête', async () => {
    await searchChunks(userId, "'; drop table documents; --", 5);
    await searchChunks(userId, 'a & | ! ( ) :* b', 5);
    assert.ok((await query('select count(*)::int as n from documents'))[0].n > 0);
  });

  it('ne retourne jamais les données d’un autre propriétaire', async () => {
    assert.equal((await searchChunks('22222222-2222-4222-8222-222222222222', 'impot', 5)).length, 0);
  });

  it('construit des requêtes OR sûres', () => {
    assert.equal(orQueryFrom('Le taux de TVA ?'), 'le | taux | de | tva');
    assert.equal(orQueryFrom('a'), null);
    assert.equal(orQueryFrom('taux & tva | ! ( :*'), 'taux | tva');
  });

  it('retrouve le propriétaire via OWNER_EMAIL', async () => {
    resetOwnerCache();
    assert.equal(await getOwnerId(), userId);
  });
});

describe('suppression', () => {
  it('supprime document, passages et fichier — et seulement pour son propriétaire', async () => {
    const [doc] = await listDocuments(userId);
    const pathname = (await query('select blob_pathname from documents where id = $1', [doc.id]))[0].blob_pathname;
    const { io, removed } = fakeBlobs({ [pathname]: new Uint8Array([1]) });

    const stranger = await removeDocument('22222222-2222-4222-8222-222222222222', doc.id, io);
    assert.ok(!stranger.ok && stranger.status === 404);
    assert.equal(removed.length, 0);

    const result = await removeDocument(userId, doc.id, io);
    assert.ok(result.ok);
    assert.deepEqual(removed, [pathname]);
    assert.equal((await query('select 1 from document_chunks where document_id = $1', [doc.id])).length, 0);
  });

  it('réussit même si le fichier source est déjà absent du stockage', async () => {
    const [doc] = await listDocuments(userId);
    const io = { read: async () => null, remove: async () => { throw new Error('introuvable'); } };
    const result = await removeDocument(userId, doc.id, io);
    assert.ok(result.ok && result.storageWarning === 'introuvable');
  });
});
