create table if not exists scim_mappings (
  provider_id text not null references auth_providers (id) on delete cascade,
  kind text not null check (kind in ('user', 'group')),
  external_id text not null,
  local_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (provider_id, kind, external_id),
  unique (provider_id, kind, local_id)
);

create table if not exists user_invitations (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  token_hash text not null unique,
  email text not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
