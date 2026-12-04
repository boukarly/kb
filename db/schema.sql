-- Schéma Neon (Postgres) de la base de connaissance.
-- Idempotent : peut être rejoué à chaque déploiement.
-- Pas de RLS : l'accès aux données
-- passe uniquement par les fonctions serveur (api/), qui filtrent par owner_id.

create table if not exists users (
  id              uuid primary key default gen_random_uuid(),
  email           text not null,
  password_hash   text not null,
  display_name    text,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  created_at      timestamptz not null default now()
);
create unique index if not exists users_email_lower_uq on users (lower(email));

create table if not exists documents (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references users(id) on delete cascade,
  title             text not null,
  original_filename text not null,
  mime_type         text not null,
  extension         text not null,
  size_bytes        bigint not null check (size_bytes >= 0),
  blob_pathname     text not null,
  checksum_sha256   text,
  status            text not null default 'uploaded'
                    check (status in ('uploaded','extracting','chunking','ready','failed')),
  progress          integer not null default 0 check (progress between 0 and 100),
  current_stage     text,
  page_count        integer check (page_count is null or page_count >= 0),
  chunk_count       integer not null default 0 check (chunk_count >= 0),
  language          text,
  error_code        text,
  error_message     text,
  metadata          jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index if not exists documents_blob_pathname_uq on documents (blob_pathname);
create unique index if not exists documents_owner_checksum_uq
  on documents (owner_id, checksum_sha256) where checksum_sha256 is not null;
create index if not exists documents_owner_created_idx on documents (owner_id, created_at desc);

create table if not exists document_chunks (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null references documents(id) on delete cascade,
  owner_id      uuid not null references users(id) on delete cascade,
  chunk_index   integer not null check (chunk_index >= 0),
  content       text not null,
  heading       text,
  page_start    integer check (page_start is null or page_start >= 0),
  page_end      integer check (page_end is null or page_end >= 0),
  token_count   integer check (token_count is null or token_count >= 0),
  metadata      jsonb not null default '{}'::jsonb,
  search_vector tsvector generated always as (
    to_tsvector('simple', coalesce(heading, '') || ' ' || coalesce(content, ''))
  ) stored,
  created_at    timestamptz not null default now()
);
create unique index if not exists document_chunks_doc_idx_uq on document_chunks (document_id, chunk_index);
create index if not exists document_chunks_owner_idx on document_chunks (owner_id);
create index if not exists document_chunks_search_idx on document_chunks using gin (search_vector);

create table if not exists audit_logs (
  id            uuid primary key default gen_random_uuid(),
  actor_id      uuid,
  action        text not null,
  resource_type text not null,
  resource_id   uuid,
  details       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on audit_logs (created_at desc);
