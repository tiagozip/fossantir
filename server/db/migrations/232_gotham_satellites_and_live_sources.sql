create table if not exists gotham_satellites (
    norad integer primary key,
    name text not null,
    groups text[] not null default '{}',
    omm jsonb not null,
    owner text,
    launch_date date,
    updated_at timestamptz not null default now()
);

create table if not exists gotham_satellite_fetches (
    name text primary key,
    fetched_at timestamptz not null,
    count integer not null default 0,
    error text
);

create table if not exists gotham_live_cache (
    key text primary key,
    value jsonb not null,
    expires_at timestamptz not null,
    fetched_at timestamptz not null default now()
);
create index if not exists gotham_live_cache_expires on gotham_live_cache (expires_at);
