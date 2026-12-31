create table geotime_catalog (
  kind text not null,
  rid text not null,
  namespace text not null,
  source_system_id text,
  value jsonb not null,
  primary key (kind, rid, namespace)
);
create unique index geotime_catalog_integration_rid_idx on geotime_catalog (rid) where kind = 'integration';
create index geotime_catalog_namespace_idx on geotime_catalog (kind, namespace);
create index geotime_catalog_source_idx on geotime_catalog (kind, source_system_id);
