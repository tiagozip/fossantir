create table if not exists artifacts_repositories (
  rid text primary key,
  backing_rids jsonb not null default '[]',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists artifacts_objects (
  repository_rid text not null,
  layout text not null,
  path text not null,
  content bytea not null,
  content_type text not null,
  size_bytes bigint not null,
  recalled_reason text,
  recalled_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (repository_rid, layout, path)
);
