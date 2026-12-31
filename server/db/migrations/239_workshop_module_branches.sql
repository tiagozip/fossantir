create table if not exists workshop_module_branches (
  rid text not null,
  branch_rid text not null,
  data jsonb not null,
  primary key (rid, branch_rid)
);
