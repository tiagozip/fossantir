create table carbon_resource_updates (
 content_rid text primary key,
 resource_rid text not null,
 content jsonb not null,
 updated_at timestamptz not null default now(),
 archived_at timestamptz
);
create index carbon_resource_updates_resource on carbon_resource_updates (resource_rid, updated_at, content_rid);
