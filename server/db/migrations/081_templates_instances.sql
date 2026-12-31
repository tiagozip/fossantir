create table if not exists templates_instances (
  instance_rid text primary key,
  template_rid text not null,
  template_manifest_rid text not null,
  root_rid text not null,
  template_version text not null,
  name text not null,
  artifact_mappings jsonb not null default '{}',
  excluded_inputs jsonb not null default '[]',
  excluded_artifacts jsonb not null default '[]',
  mapped_inputs jsonb not null default '{}',
  deploy_state text not null default 'SUCCESS',
  lock_state text not null default 'UNLOCKED',
  resource_mutability jsonb not null default '{}',
  input_source_folders jsonb not null default '[]',
  input_placeholders_folder text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists templates_instances_template on templates_instances (template_rid);
create index if not exists templates_instances_manifest on templates_instances (template_manifest_rid);
