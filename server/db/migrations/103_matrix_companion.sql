create table if not exists matrix_channels (
  channel_gid text primary key,
  room_id text unique not null,
  data jsonb not null
);

create table if not exists matrix_chat_integrations (
  namespace_rid text not null,
  integration_name text not null,
  data jsonb not null,
  primary key (namespace_rid, integration_name)
);
