create table magritte_tasks (
    job_spec_rid text primary key,
    source_id text not null,
    task jsonb not null
);

create index magritte_tasks_source_idx on magritte_tasks (source_id, job_spec_rid);
