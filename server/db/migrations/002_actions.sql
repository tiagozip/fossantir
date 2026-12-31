create table if not exists action_records (
  action_rid text primary key,
  action_type_rid text not null,
  parameters jsonb not null default '{}',
  edits jsonb not null default '[]',
  applied_at timestamptz not null,
  reverted boolean not null default false,
  seq bigserial
);

create table if not exists action_scenarios (
  scenario_rid text primary key,
  created_by text not null,
  created_at timestamptz not null,
  status text not null,
  base jsonb,
  action_rids jsonb not null default '[]',
  rebased_at timestamptz,
  merged_at timestamptz,
  seq bigserial
);
