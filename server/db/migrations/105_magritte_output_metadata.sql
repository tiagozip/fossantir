create table magritte_output_metadata (
    source_id text not null,
    resource_identifier text not null,
    metadata_key text not null,
    metadata jsonb not null,
    updated_at timestamptz not null default now(),
    primary key (resource_identifier, metadata_key, source_id)
);
