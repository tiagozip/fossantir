alter table stemma_pull_requests add column if not exists options jsonb not null default '{}'::jsonb;
