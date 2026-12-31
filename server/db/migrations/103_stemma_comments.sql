create table stemma_pull_request_comments (
    rid text primary key,
    pull_request_rid text not null references stemma_pull_requests(rid) on delete cascade,
    kind text not null,
    content jsonb not null,
    location jsonb,
    metadata jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index stemma_pull_request_comments_parent on stemma_pull_request_comments (pull_request_rid, kind);
