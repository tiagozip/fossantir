create table if not exists carbon_workspace_versions (
  rid text not null,
  version integer not null,
  is_published boolean not null default false,
  configuration jsonb not null,
  metadata jsonb not null,
  created_at timestamptz not null default now(),
  primary key (rid, version)
);
create index if not exists carbon_workspace_versions_published on carbon_workspace_versions (rid, is_published, version);

create table if not exists carbon_workspace_members (
  rid text primary key,
  group_ids text[] not null default '{}'
);
