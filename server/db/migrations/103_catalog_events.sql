create table if not exists catalog_events (
    id bigint generated always as identity primary key,
    event_type text not null,
    dataset_rid text not null,
    transaction_rid text not null,
    created_at timestamptz not null default now()
);
