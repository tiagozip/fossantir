alter table object_types add column if not exists datasources jsonb not null default '[]'::jsonb;
