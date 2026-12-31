create table if not exists geotime_datasources (
  datasource_rid text primary key,
  dataset_rid text not null,
  branch text not null,
  integration_rid text,
  configuration jsonb not null,
  observations jsonb not null default '[]',
  built_at timestamptz,
  unique (integration_rid)
);
