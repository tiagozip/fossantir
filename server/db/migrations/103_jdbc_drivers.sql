create table if not exists jdbc_drivers (
  id text primary key,
  file_name text not null,
  content bytea not null,
  parent_rid text,
  verify_signature boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  migration_status text not null default 'NOT_MIGRATED',
  migrated_resource_rid text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists jdbc_driver_agents (
  driver_id text not null references jdbc_drivers(id) on delete cascade,
  agent_id text not null,
  assigned_at timestamptz not null default now(),
  primary key (driver_id, agent_id)
);
