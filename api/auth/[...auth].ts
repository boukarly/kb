import { Auth } from '@auth/core';

import { authConfig } from '../_lib/auth.js';

// Auth.js gère /api/auth/csrf, /session, /callback/credentials, /signout…
async function handler(request: Request) {
  return Auth(request, authConfig());
}

export const GET = handler;
export const POST = handler;
