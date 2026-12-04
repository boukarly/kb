import { authHandler } from '../_lib/auth.js';

// Chemins à un segment : /csrf, /session, /providers, /signout…
// (Vercel ne route pas les chemins plus profonds vers ce fichier : voir callback/credentials.ts)
export const GET = authHandler;
export const POST = authHandler;
