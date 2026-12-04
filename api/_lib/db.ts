import { neon } from '@neondatabase/serverless';

export type Row = Record<string, any>;
export type QueryFn = (text: string, params?: unknown[]) => Promise<Row[]>;

let implementation: QueryFn | null = null;

/** Réservé aux tests : remplace le driver Neon par un Postgres local. */
export function setQueryImplementation(next: QueryFn | null) {
  implementation = next;
}

function connectionString() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

export async function query(text: string, params: unknown[] = []): Promise<Row[]> {
  if (!implementation) {
    const url = connectionString();
    if (!url) throw new Error('DATABASE_URL manquante (connexion Neon).');
    const sql = neon(url);
    implementation = (queryText, queryParams = []) =>
      sql.query(queryText, queryParams) as Promise<Row[]>;
  }
  return implementation(text, params);
}

export async function queryOne(text: string, params: unknown[] = []) {
  const rows = await query(text, params);
  return rows[0] ?? null;
}
