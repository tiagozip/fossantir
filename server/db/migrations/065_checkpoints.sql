create table if not exists checkpoint_configs (
  rid text primary key,
  seq bigserial,
  config jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists checkpoint_records (
  rid text primary key,
  seq bigserial,
  record jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists checkpoint_reauthentications (
  reauthentication_id text primary key,
  completed_at timestamptz not null default now()
);
