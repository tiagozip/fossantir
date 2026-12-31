create table if not exists semantic_search_indexes (
    rid text primary key,
    config jsonb not null,
    owner_id text not null,
    user_scoped boolean not null default false,
    resource_backed boolean not null default false,
    dimensions integer check (dimensions > 0),
    created_at timestamptz not null default now()
);

create table if not exists semantic_search_documents (
    index_rid text not null references semantic_search_indexes(rid) on delete cascade,
    document_id text not null,
    document jsonb not null,
    embedding jsonb not null,
    primary key (index_rid, document_id)
);
