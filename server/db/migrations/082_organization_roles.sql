create table if not exists user_organization_roles (
  user_id uuid not null references users (id) on delete cascade,
  role_id text not null,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, role_id)
);

create table if not exists group_organization_roles (
  group_id uuid not null references groups (id) on delete cascade,
  role_id text not null,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (group_id, role_id)
);

create index if not exists idx_user_organization_roles_role on user_organization_roles (role_id);
create index if not exists idx_group_organization_roles_role on group_organization_roles (role_id);

insert into user_organization_roles (user_id, role_id)
select id, 'organization-administrator' from users where is_admin = true
on conflict do nothing;

insert into group_organization_roles (group_id, role_id, granted_by, granted_at)
select group_id, 'organization-administrator', granted_by, granted_at from org_admin_groups
on conflict do nothing;
