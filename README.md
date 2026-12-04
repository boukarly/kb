# Mansour Knowledge Base

Bibliothèque documentaire privée : on y dépose des PDF, DOCX, TXT et Markdown, le texte est
extrait et indexé, puis la bibliothèque est interrogeable depuis ChatGPT, Claude ou tout client
**MCP**. Application mono-utilisateur, hébergée entièrement sur Vercel.

## Architecture

| Rôle | Technologie |
| --- | --- |
| Interface | React 19 + Vite + TypeScript |
| API | Vercel Functions (`api/`) |
| Authentification | [Auth.js](https://authjs.dev) (`@auth/core`), email + mot de passe, session JWT en cookie |
| Base de données | Neon (Postgres), recherche plein texte `tsvector` |
| Fichiers | Vercel Blob, accès **privé** (upload direct navigateur → Blob) |
| Extraction | `unpdf` (PDF), `fflate` (DOCX), texte brut (TXT/MD) |
| MCP | `mcp-handler`, endpoint `/api/mcp` |

Flux d'import : le navigateur envoie le fichier directement dans Vercel Blob (jeton délivré par
`/api/blob-upload`), puis appelle `POST /api/documents`, qui lit le fichier, extrait le texte,
le découpe en passages et l'indexe.

## Variables d'environnement

Voir `.env.example`. Neon et Blob injectent leurs variables automatiquement quand ils sont
connectés au projet Vercel ; il reste à définir `AUTH_SECRET`, `OWNER_EMAIL`, `MCP_STATIC_API_KEY`
et `APP_URL`.

## Base de données

Le schéma (`db/schema.sql`) est idempotent et appliqué automatiquement à chaque build
(`npm run db:migrate`). Il est ignoré s'il n'y a pas de `DATABASE_URL`.

## Première utilisation

1. Ouvrir le site, puis « Créer le compte propriétaire ». Seule l'adresse `OWNER_EMAIL` est
   acceptée, et une seule fois.
2. Glisser des documents (10 Mo maximum chacun). Un même fichier ne peut pas être importé deux fois.

**Mot de passe oublié** — il n'y a pas d'envoi d'email. Depuis un terminal :

```bash
NEW_PASSWORD='nouveau mot de passe' DATABASE_URL='postgresql://…' npm run user:set-password -- vous@exemple.com
```

Après 10 échecs de connexion, le compte est verrouillé 15 minutes (la commande ci-dessus lève aussi le verrou).

## Serveur MCP

**Le plus simple** : connecté au site, le bandeau « Endpoint MCP » a un bouton **Copier** qui donne le lien complet, clé incluse (la clé n'est pas affichée à l'écran). Ne pas le partager.

URL : `https://<votre-domaine>/api/mcp`. L'accès exige la clé `MCP_STATIC_API_KEY`, soit en
en-tête `Authorization: Bearer <clé>`, soit dans l'URL : `https://<votre-domaine>/api/mcp?key=<clé>`
(pour les connecteurs qui n'acceptent pas d'en-tête personnalisé).

Outils : `search`, `list_documents`, `get_document`, `fetch_chunk`, `fetch`. Tous en lecture seule.

> L'OAuth n'est pas pris en charge : les connecteurs qui l'exigent ne fonctionneront pas.
> Garder la clé secrète ; en cas de fuite, la changer dans Vercel et redéployer.

## Développement

```bash
npm install
npm test        # tests serveur sur un vrai Postgres local (PGlite), sans réseau
npm run lint    # typecheck front + API
npm run build   # migration (si DATABASE_URL), typecheck, build Vite
```

`npm run dev` ne sert que l'interface ; pour tester les routes `api/` en local, utiliser `vercel dev`.
