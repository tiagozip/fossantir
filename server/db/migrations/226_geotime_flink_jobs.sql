create table if not exists geotime_flink_jobs (
  datasource_rid text primary key,
  job_id text not null,
  attempts integer not null default 0,
  state text not null,
  observation_count integer not null default 0,
  error text,
  submitted_at timestamptz not null default now()
);
