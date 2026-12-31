create table if not exists org_admin_groups (
  group_id uuid primary key references groups (id) on delete cascade,
  granted_by uuid,
  granted_at timestamptz not null default now()
);
