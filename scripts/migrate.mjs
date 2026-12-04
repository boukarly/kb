// Applique db/schema.sql sur Neon (idempotent, en une seule transaction).
// Lancé à chaque build Vercel ; ignoré s'il n'y a pas de base configurée (CI, dev local).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { neon } from '@neondatabase/serverless';

export function splitStatements(sql) {
  return sql
    .replace(/^\s*--.*$/gm, '')
    .split(/;[ \t]*(?:\r?\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function main() {
  const url =
    process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    console.log('[db:migrate] Aucune DATABASE_URL : migration ignorée.');
    return;
  }

  const statements = splitStatements(
    readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'),
  );
  const sql = neon(url);
  await sql.transaction((txn) => statements.map((statement) => txn.query(statement)));
  console.log(`[db:migrate] Schéma à jour (${statements.length} instructions).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('[db:migrate] Échec :', error.message);
    process.exit(1);
  });
}
