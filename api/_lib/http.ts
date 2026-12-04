export function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

export function errorResponse(status: number, message: string, extra: object = {}) {
  return json({ error: message, ...extra }, status);
}

/**
 * Défense en profondeur contre le CSRF sur les routes qui modifient des données
 * (le cookie de session est déjà SameSite=Lax). Les navigateurs envoient
 * l'en-tête Origin sur tout POST/DELETE.
 */
export function isSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function ownerEmail() {
  return (process.env.OWNER_EMAIL || process.env.MCP_ALLOWED_EMAIL || '')
    .trim()
    .toLowerCase();
}
