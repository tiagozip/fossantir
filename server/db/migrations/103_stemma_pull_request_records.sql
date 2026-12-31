create table stemma_pull_request_records (
    version_id bigserial primary key,
    pull_request_rid text not null references stemma_pull_requests(rid) on delete cascade,
    record jsonb not null,
    created_at timestamptz not null default now()
);
create index stemma_pull_request_records_rid on stemma_pull_request_records(pull_request_rid, version_id);
alter table stemma_pull_request_approvals add column file_review_status jsonb not null default '{}';
