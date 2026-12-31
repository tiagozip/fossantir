create table if not exists stored_procedures (
  rid text primary key,
  security_rid text not null,
  name text not null,
  created_at timestamptz not null default now()
);
create table if not exists stored_procedure_specs (
  uuid text primary key,
  procedure_rid text not null references stored_procedures(rid) on delete cascade,
  version text not null,
  spec jsonb not null,
  created_at timestamptz not null default now(),
  unique(procedure_rid, version)
);
create index if not exists stored_procedures_security_idx on stored_procedures(security_rid);
