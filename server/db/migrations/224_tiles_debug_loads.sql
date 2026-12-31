create table if not exists tiles_debug_loads (
    id bigserial primary key,
    source_id text not null,
    z integer not null,
    x integer not null,
    y integer not null,
    status integer not null,
    bytes integer not null,
    duration_ms double precision not null,
    upstream boolean not null,
    loaded_at timestamptz not null default now()
);
create index if not exists tiles_debug_loads_source_time on tiles_debug_loads (source_id, loaded_at desc);
