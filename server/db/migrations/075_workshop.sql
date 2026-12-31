create table if not exists workshop_modules (
  rid text primary key,
  data jsonb not null
);

create table if not exists workshop_module_versions (
  seq bigserial primary key,
  rid text not null,
  version text not null,
  snapshot jsonb not null,
  unique (rid, version)
);

create table if not exists workshop_module_drafts (
  rid text primary key,
  draft jsonb not null
);
