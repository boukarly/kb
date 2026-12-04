import { authHandler } from '../../_lib/auth.js';

// Fichier explicite : le fourre-tout [...auth].ts ne reçoit pas /api/auth/callback/credentials sur Vercel.
export const GET = authHandler;
export const POST = authHandler;
