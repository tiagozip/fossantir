create table if not exists users (
  id uuid primary key,
  username text not null,
  display_name text not null default '',
  email text not null default '',
  status text not null default 'active' check (status in ('active', 'disabled')),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists users_username on users (lower(username));

create table if not exists password_credentials (
  user_id uuid primary key references users (id) on delete cascade,
  hash text not null,
  updated_at timestamptz not null default now()
);

create table if not exists passkey_credentials (
  id text primary key,
  user_id uuid not null references users (id) on delete cascade,
  public_key bytea not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  name text not null default '',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists passkey_credentials_user on passkey_credentials (user_id);

create table if not exists auth_providers (
  id text primary key,
  type text not null check (type in ('password', 'passkey', 'oidc')),
  display_name text not null default '',
  enabled boolean not null default false,
  config jsonb not null default '{}',
  created_at timestamptz not null default now()
);
insert into auth_providers (id, type, display_name, enabled) values
  ('password', 'password', 'Username and password', true),
  ('passkey', 'passkey', 'Passkeys', true)
on conflict (id) do nothing;

create table if not exists oidc_identities (
  provider_id text not null references auth_providers (id) on delete cascade,
  subject text not null,
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (provider_id, subject)
);

create table if not exists sessions (
  id text primary key,
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz not null default now(),
  ip text not null default '',
  user_agent text not null default ''
);
create index if not exists sessions_user on sessions (user_id);

create table if not exists groups (
  id uuid primary key,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);
create unique index if not exists groups_name on groups (lower(name));

create table if not exists group_members (
  group_id uuid not null references groups (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  primary key (group_id, user_id)
);

create table if not exists api_tokens (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  description text not null default '',
  hash text not null unique,
  client_id text not null default 'user-generated',
  state text not null default 'ENABLED' check (state in ('ENABLED', 'DISABLED')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists api_tokens_user on api_tokens (user_id);
