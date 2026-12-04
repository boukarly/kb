import { Auth, type AuthConfig } from '@auth/core';
import Credentials from '@auth/core/providers/credentials';
import bcrypt from 'bcryptjs';

import { query, queryOne } from './db.js';

export const MAX_FAILED_ATTEMPTS = 10;
export const LOCK_MINUTES = 15;
export const MIN_PASSWORD_LENGTH = 10;

// Hash valide mais inutilisable : garde un temps de réponse identique quand l'email n'existe pas.
const DUMMY_HASH = '$2b$12$nRHAaES3cSdILO2O0w9NyO1wOwAiGSB7M8pijII0HkEkSf./RT6ii';

export type SessionUser = { id: string; email: string; name: string | null };

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function verifyCredentials(
  email: string,
  password: string,
): Promise<SessionUser | null> {
  const normalized = email.trim().toLowerCase();
  const user = await queryOne(
    `select id, email, display_name, password_hash, locked_until
       from users where lower(email) = $1`,
    [normalized],
  );

  const locked = Boolean(user?.locked_until && new Date(user.locked_until) > new Date());
  const valid = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);

  if (!user || locked || !valid) {
    if (user && !locked) {
      await query(
        `update users
            set failed_attempts = failed_attempts + 1,
                locked_until = case when failed_attempts + 1 >= $2
                                    then now() + make_interval(mins => $3::int)
                                    else locked_until end
          where id = $1`,
        [user.id, MAX_FAILED_ATTEMPTS, LOCK_MINUTES],
      );
    }
    return null;
  }

  await query('update users set failed_attempts = 0, locked_until = null where id = $1', [user.id]);
  return { id: user.id, email: user.email, name: user.display_name ?? null };
}

export function authConfig(): AuthConfig {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET manquant.');

  return {
    basePath: '/api/auth',
    secret,
    trustHost: true,
    session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 },
    pages: { signIn: '/', error: '/' },
    providers: [
      Credentials({
        credentials: { email: {}, password: {} },
        async authorize(credentials) {
          const email = typeof credentials?.email === 'string' ? credentials.email : '';
          const password = typeof credentials?.password === 'string' ? credentials.password : '';
          if (!email || !password) return null;
          const user = await verifyCredentials(email, password);
          return user ? { id: user.id, email: user.email, name: user.name } : null;
        },
      }),
    ],
    callbacks: {
      jwt({ token, user }) {
        if (user?.id) token.uid = user.id;
        return token;
      },
      session({ session, token }) {
        if (session.user && typeof token.uid === 'string') {
          (session.user as { id?: string }).id = token.uid;
        }
        return session;
      },
    },
  };
}

/** Lit la session depuis le cookie JWT d'Auth.js (aucun appel base de données). */
export async function getSessionUser(request: Request): Promise<SessionUser | null> {
  const cookie = request.headers.get('cookie');
  if (!cookie) return null;

  const url = new URL('/api/auth/session', request.url);
  const response = await Auth(new Request(url, { headers: { cookie } }), authConfig());
  if (!response.ok) return null;

  const session = (await response.json()) as {
    user?: { id?: string; email?: string; name?: string | null };
  } | null;
  if (!session?.user?.id || !session.user.email) return null;
  return { id: session.user.id, email: session.user.email, name: session.user.name ?? null };
}

/** Point d'entrée commun des routes Auth.js (csrf, session, callback/credentials, signout…). */
export function authHandler(request: Request) {
  return Auth(request, authConfig());
}
