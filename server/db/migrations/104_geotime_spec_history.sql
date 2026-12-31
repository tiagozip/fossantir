create table geotime_spec_history (
  revision bigint generated always as identity primary key,
  datasource_rid text not null,
  integration_rid text,
  dataset_rid text not null,
  branch text not null,
  configuration jsonb not null,
  changed_at timestamptz not null default now(),
  deleted boolean not null default false
);
create function geotime_record_spec_change() returns trigger language plpgsql as $$
begin
  if TG_OP = 'DELETE' then
    insert into geotime_spec_history (datasource_rid, integration_rid, dataset_rid, branch, configuration, deleted)
    values (OLD.datasource_rid, OLD.integration_rid, OLD.dataset_rid, OLD.branch, OLD.configuration, true);
    return OLD;
  end if;
  if TG_OP = 'INSERT' or NEW.configuration is distinct from OLD.configuration or NEW.dataset_rid is distinct from OLD.dataset_rid or NEW.branch is distinct from OLD.branch then
    insert into geotime_spec_history (datasource_rid, integration_rid, dataset_rid, branch, configuration)
    values (NEW.datasource_rid, NEW.integration_rid, NEW.dataset_rid, NEW.branch, NEW.configuration);
  end if;
  return NEW;
end;
$$;
create trigger geotime_spec_changes after insert or update or delete on geotime_datasources
for each row execute function geotime_record_spec_change();
