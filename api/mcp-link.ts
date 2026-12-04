import { getSessionUser } from './_lib/auth.js';
import { errorResponse, json } from './_lib/http.js';

// Lien MCP prêt à coller dans ChatGPT/Claude, clé incluse.
// Réservé au propriétaire connecté : la clé n'est jamais visible dans le dashboard Vercel.
export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return errorResponse(401, 'Authentification requise.');

  const key = process.env.MCP_STATIC_API_KEY || '';
  if (!key) {
    return errorResponse(404, 'Clé MCP non configurée sur cet environnement (MCP_STATIC_API_KEY).');
  }

  const origin = new URL(request.url).origin;
  return json({ url: `${origin}/api/mcp?key=${encodeURIComponent(key)}` });
}
