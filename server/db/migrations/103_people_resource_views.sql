create table if not exists people_resource_views (
  resource_rid text not null,
  user_id text not null,
  viewed_at timestamptz not null default now()
);
create index if not exists people_resource_views_rid_time on people_resource_views (resource_rid, viewed_at);
