create table if not exists cipher_channels (
  rid text primary key,
  name text not null,
  cipher_type text not null,
  cipher_text_version text not null,
  parent_rid text not null,
  encryption_key jsonb not null,
  decryption_key jsonb,
  compromised boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists cipher_licenses (
  rid text primary key,
  channel_rid text not null references cipher_channels (rid) on delete cascade,
  name text not null,
  permits jsonb not null default '[]',
  expiration timestamptz,
  editors_can_move boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now()
);

create index if not exists cipher_licenses_channel on cipher_licenses (channel_rid);

create table if not exists cipher_usage (
  license_rid text not null references cipher_licenses (rid) on delete cascade,
  user_id text not null,
  request_type text not null,
  count integer not null default 0,
  last_reset_time timestamptz not null default now(),
  primary key (license_rid, user_id, request_type)
);
