create table if not exists resources (
  rid text primary key,
  name text not null,
  type text not null,
  parent text,
  created_by text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  description text,
  metadata jsonb not null default '{}',
  seq bigserial
);
create index if not exists resources_parent on resources (parent);

create table if not exists branches (
  rid text primary key,
  id text not null,
  dataset_rid text not null,
  parent_branch_id text,
  created_at timestamptz not null,
  seq bigserial
);
create index if not exists branches_dataset on branches (dataset_rid);

create table if not exists transactions (
  rid text primary key,
  dataset_rid text not null,
  branch_id text not null,
  status text not null,
  type text not null,
  started_at timestamptz not null,
  closed_at timestamptz,
  seq bigserial
);
create index if not exists transactions_dataset on transactions (dataset_rid);

create table if not exists dataset_schemas (
  dataset_rid text not null,
  branch_id text not null,
  fields jsonb not null,
  seq bigserial,
  primary key (dataset_rid, branch_id)
);

create table if not exists files (
  dataset_rid text not null,
  transaction_rid text not null,
  path text not null,
  size_bytes bigint not null,
  location text not null,
  seq bigserial,
  primary key (dataset_rid, transaction_rid, path)
);

create table if not exists connections (
  rid text primary key,
  name text not null unique,
  type text not null check (type in ('clickhouse', 'postgres', 'duckdb', 'sqlite', 'files')),
  config jsonb not null default '{}',
  secret_ref text,
  created_at timestamptz not null default now(),
  seq bigserial
);

create table if not exists dataset_sources (
  dataset_rid text primary key,
  connection_rid text not null references connections (rid),
  table_ref text,
  query text,
  seq bigserial,
  check ((table_ref is null) <> (query is null))
);

create table if not exists object_types (
  id text primary key,
  rid text not null unique,
  dataset_rid text not null,
  primary_key text not null,
  title_property text,
  display_name text,
  plural_display_name text,
  properties jsonb not null default '[]',
  seq bigserial
);

create table if not exists link_types (
  id text primary key,
  rid text not null unique,
  from_object_type text not null,
  from_key text not null,
  to_object_type text not null,
  to_key text not null,
  cardinality text not null default 'ONE_TO_MANY',
  metadata jsonb not null default '{}',
  seq bigserial
);

create table if not exists kv (
  namespace text not null,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (namespace, key)
);
