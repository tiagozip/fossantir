create table if not exists templates_manifests (
  manifest_rid text primary key,
  template_rid text not null,
  root_rid text not null,
  version text not null,
  name text not null,
  artifacts jsonb not null default '[]',
  default_deploy_target_name text,
  blacklisted boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now(),
  changelog text not null default '',
  changelog_by text,
  changelog_at timestamptz
);

create index if not exists templates_manifests_template on templates_manifests (template_rid);

create table if not exists templates_configs (
  template_rid text primary key,
  config jsonb not null
);
