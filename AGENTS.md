# AGENTS.md

## Stack

Application mono-utilisateur déployée sur Vercel : React/Vite (`src/`), Vercel Functions (`api/`),
Neon Postgres (`db/schema.sql`), Vercel Blob privé pour les fichiers, Auth.js (credentials) pour la
connexion. Voir `README.md`.

- Aucune clé en dur : tout passe par les variables d'environnement (`.env.example`).
- Le serveur filtre toujours par `owner_id` (pas de RLS : le navigateur n'accède jamais à la base).
- La logique serveur testable est dans `api/_lib/` ; `npm test` l'exécute sur PGlite (Postgres local).
- Les imports relatifs dans `api/` portent l'extension `.js` (ESM strict sur Vercel).
