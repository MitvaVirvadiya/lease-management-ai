import { closePool, getPool } from "./pool.js";
import { pathToFileURL } from "node:url";

// The agents own the `rag` schema. The REST API's Drizzle `db:push` only manages `public`, so the two never touch each other's tables.
export const migrateSql = (dimensions: number) => `
create extension if not exists vector;
create schema if not exists rag;

create table if not exists rag.documents (
  id            uuid primary key default gen_random_uuid(),
  content_hash  text not null unique,
  filename      text,
  total_pages   int  not null,
  created_at    timestamptz not null default now()
);

create table if not exists rag.chunks (
  id           bigserial primary key,
  document_id  uuid not null references rag.documents(id) on delete cascade,
  chunk_index  int  not null,
  heading      text not null,
  text         text not null,
  page_start   int  not null,
  page_end     int  not null,
  embedding    vector(${dimensions}) not null,
  unique (document_id, chunk_index)
);

create table if not exists rag.check_runs (
  id            bigserial primary key,
  document_id   uuid not null references rag.documents(id) on delete cascade,
  decision      text not null check (decision in ('approved', 'human_review', 'rejected')),
  score         int  not null check (score between 0 and 100),
  rules         jsonb not null,
  results       jsonb not null,
  reasons       jsonb not null,
  created_at    timestamptz not null default now()
);

alter table rag.check_runs add column if not exists duration_ms int;
create index if not exists check_runs_created_at on rag.check_runs (created_at);

create index if not exists chunks_embedding_hnsw on rag.chunks using hnsw (embedding vector_cosine_ops);
`;

export const migrate = async (dimensions = Number(process.env.EMBED_DIMENSIONS ?? 768)) => {
  await getPool().query(migrateSql(dimensions));
};

// `npm run db:migrate -w @lease-os/agents`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await migrate();
  console.log("rag schema ready");
  await closePool();
}
