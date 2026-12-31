create table if not exists audit_log (
  id bigserial primary key,
  ts timestamptz not null default now(),
  action text not null,
  outcome text not null,
  actor_id text,
  actor_username text,
  auth_kind text,
  session_id text,
  token_id text,
  ip text,
  user_agent text,
  method text,
  path text,
  status integer,
  service text,
  rid text,
  detail jsonb not null default '{}'
);

create index if not exists audit_log_ts_idx on audit_log (ts desc, id desc);
create index if not exists audit_log_actor_idx on audit_log (actor_id, id desc);
create index if not exists audit_log_rid_idx on audit_log (rid, id desc);
create index if not exists audit_log_action_idx on audit_log (action, id desc);
