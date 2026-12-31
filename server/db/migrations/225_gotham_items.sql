create table if not exists gotham_items (
    kind text not null,
    id text not null,
    data jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (kind, id)
);
create index if not exists gotham_items_kind_updated on gotham_items (kind, updated_at);
