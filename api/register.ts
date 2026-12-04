import { hashPassword, MIN_PASSWORD_LENGTH } from './_lib/auth.js';
import { query, queryOne } from './_lib/db.js';
import { errorResponse, isSameOrigin, json, ownerEmail } from './_lib/http.js';

async function registrationOpen() {
  if (!ownerEmail()) return false;
  const row = await queryOne('select count(*)::int as count from users');
  return (row?.count ?? 0) === 0;
}

export async function GET() {
  try {
    return json({ open: await registrationOpen() });
  } catch {
    return json({ open: false });
  }
}

// Application mono-utilisateur : seul OWNER_EMAIL peut créer le compte, une seule fois.
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return errorResponse(403, 'Origine refusée.');

  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, 'Requête invalide.');
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!(await registrationOpen())) {
    return errorResponse(403, 'La création de compte est fermée.');
  }
  if (email !== ownerEmail()) {
    return errorResponse(403, 'Cette adresse n’est pas autorisée à créer le compte.');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return errorResponse(
      400,
      `Le mot de passe doit comporter au moins ${MIN_PASSWORD_LENGTH} caractères.`,
    );
  }

  try {
    await query('insert into users (email, password_hash) values ($1, $2)', [
      email,
      await hashPassword(password),
    ]);
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      return errorResponse(409, 'Le compte existe déjà.');
    }
    throw error;
  }
  return json({ ok: true }, 201);
}
