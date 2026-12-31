create table if not exists encrypted_credentials (
  scope text not null,
  id text not null,
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);
