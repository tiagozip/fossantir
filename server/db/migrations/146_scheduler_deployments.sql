create table if not exists scheduler_deployments (
    rid text primary key,
    schedule_rid text not null,
    key_value jsonb not null,
    parameter_values jsonb not null,
    unique (schedule_rid, key_value)
);
