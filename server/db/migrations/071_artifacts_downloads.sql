create table if not exists artifacts_downloads (
  repository_rid text not null,
  layout text not null,
  path text not null,
  day integer not null,
  count bigint not null default 0,
  primary key (repository_rid, layout, path, day)
);
