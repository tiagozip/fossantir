create table stemma_pull_requests (
    rid text primary key,
    base_repository_rid text not null,
    base_branch_name text not null,
    head_repository_rid text not null,
    head_commitish text not null,
    title text not null,
    description text not null,
    status text not null,
    created_by text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table stemma_pull_request_approvals (
    pull_request_rid text not null references stemma_pull_requests(rid) on delete cascade,
    user_id text not null,
    status text not null,
    updated_at timestamptz not null default now(),
    primary key (pull_request_rid, user_id)
);
