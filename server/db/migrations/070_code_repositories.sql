create table if not exists code_commits (
  repo_rid text not null,
  hash text not null,
  seq bigserial,
  parents jsonb not null default '[]',
  message text not null,
  author jsonb not null,
  committer jsonb not null,
  files jsonb not null,
  primary key (repo_rid, hash)
);

create table if not exists code_refs (
  repo_rid text not null,
  kind text not null,
  name text not null,
  hash text not null,
  message text,
  tagger jsonb,
  primary key (repo_rid, kind, name)
);

create table if not exists code_repo_meta (
  repo_rid text primary key,
  default_branch text not null default 'master',
  settings jsonb not null default '{}',
  template_config jsonb
);

create table if not exists code_work_states (
  rid text primary key,
  repository_rid text not null,
  branch text not null,
  base text,
  files jsonb not null,
  original jsonb not null,
  pending jsonb not null default '[]',
  unique_state boolean not null default false
);
