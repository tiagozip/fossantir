create table if not exists templates_instance_configs (
  instance_rid text primary key references templates_instances(instance_rid) on delete cascade,
  config jsonb not null
);
