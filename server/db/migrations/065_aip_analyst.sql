create table if not exists aip_analyst_versions (
  rid text not null,
  version integer not null,
  content jsonb,
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (rid, version)
);

create table if not exists aip_analyst_group_skills (
  enrollment text not null,
  group_id text not null,
  skills jsonb not null default '[]',
  primary key (enrollment, group_id)
);
