create table if not exists flow_flows (
    rid text primary key,
    name text not null,
    flow jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists flow_runs (
    rid text primary key,
    flow_rid text not null references flow_flows (rid) on delete cascade,
    status text not null,
    run jsonb not null,
    started_at timestamptz not null default now()
);

create index if not exists flow_runs_flow_idx on flow_runs (flow_rid, started_at desc);
