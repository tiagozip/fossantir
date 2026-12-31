create table jemma_unmarking_modes (
    repository_rid text not null,
    marking_id text not null,
    mode text not null check (mode in ('STRICT', 'NEW_UNMARKINGS')),
    primary key (repository_rid, marking_id)
);

create table jemma_unmarking_approvals (
    pull_request_rid text not null references stemma_pull_requests(rid) on delete cascade,
    marking_id text not null,
    approved boolean not null,
    reviewer text not null,
    primary key (pull_request_rid, marking_id)
);
