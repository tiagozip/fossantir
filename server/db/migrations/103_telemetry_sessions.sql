create table telemetry_sessions (
    session_id text primary key,
    owning_rid text not null,
    run_rid text,
    external_id text,
    last_write timestamptz not null default now()
);

create index telemetry_sessions_owner_idx on telemetry_sessions (owning_rid, external_id, last_write desc);
create index telemetry_sessions_run_idx on telemetry_sessions (run_rid, last_write desc);
