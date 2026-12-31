create table if not exists templates_post_deploy_results (
  instance_rid text primary key references templates_instances(instance_rid) on delete cascade,
  results jsonb not null
);
