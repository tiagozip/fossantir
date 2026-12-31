create table if not exists webhooks (
  rid text primary key,
  name text not null,
  url text not null,
  parent_folder_rid text,
  created_by text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  seq bigserial
);
