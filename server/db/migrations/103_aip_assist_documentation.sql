create table if not exists aip_assist_documentation (
  rid text primary key,
  data jsonb not null
);

create table if not exists aip_assist_documents (
  documentation_rid text not null references aip_assist_documentation(rid) on delete cascade,
  name text not null,
  data jsonb not null,
  primary key (documentation_rid, name)
);
