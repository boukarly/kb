// Réinitialise le mot de passe (aucun envoi d'email : voie de secours du propriétaire).
//   NEW_PASSWORD='nouveau mot de passe' DATABASE_URL='…' npm run user:set-password -- vous@exemple.com
import { neon } from '@neondatabase/serverless';
import bcrypt from 'bcryptjs';

const email = (process.argv[2] || '').trim().toLowerCase();
const password = process.env.NEW_PASSWORD || '';
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;

if (!email || !url) {
  console.error('Usage : NEW_PASSWORD=… DATABASE_URL=… npm run user:set-password -- email');
  process.exit(1);
}
if (password.length < 10) {
  console.error('NEW_PASSWORD doit comporter au moins 10 caractères.');
  process.exit(1);
}

const sql = neon(url);
const rows = await sql.query(
  `update users
      set password_hash = $2, failed_attempts = 0, locked_until = null
    where lower(email) = $1
    returning id`,
  [email, await bcrypt.hash(password, 12)],
);
if (!rows.length) {
  console.error(`Aucun compte pour ${email}. Créez-le d'abord depuis le site.`);
  process.exit(1);
}
console.log('Mot de passe mis à jour ; verrouillage levé.');
