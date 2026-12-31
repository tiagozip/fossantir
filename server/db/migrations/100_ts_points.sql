create table if not exists ts_points (
  series_id text not null,
  t bigint not null,
  num double precision,
  str text,
  primary key (series_id, t),
  check (num is not null or str is not null)
);
