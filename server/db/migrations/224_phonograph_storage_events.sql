create table if not exists phonograph_storage_events (
  id bigserial primary key,
  kind text not null,
  object_rid text,
  object_type_id text,
  relation_id text,
  source_rid text,
  target_rid text,
  payload jsonb not null,
  custom_metadata jsonb not null default '{}',
  created_by text,
  created_at timestamptz not null default now()
);
create index phonograph_storage_object_events on phonograph_storage_events (object_rid, id);
create index phonograph_storage_type_events on phonograph_storage_events (object_type_id, id);
create index phonograph_storage_relation_events on phonograph_storage_events (relation_id, id);
