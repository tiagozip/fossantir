create table telemetry_exports (
    org_rid text not null,
    export_id text not null,
    config jsonb not null,
    primary key (org_rid, export_id)
);
