create table if not exists eddie_unit_test_previews (
    job_id uuid primary key,
    owner_id text not null,
    status text not null check (status in ('PENDING', 'RUNNING', 'FINISHED', 'CANCELLED')),
    input jsonb not null,
    result jsonb
);
