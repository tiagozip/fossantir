create table if not exists deployment_dashboards (
    deployment_rid text not null,
    dashboard_rid text not null,
    definition jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (deployment_rid, dashboard_rid)
);
