create table if not exists taurus_workflows (
    rid text primary key,
    version integer not null,
    workflow jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);