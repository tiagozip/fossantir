alter table auth_providers drop constraint if exists auth_providers_type_check;
alter table auth_providers add constraint auth_providers_type_check check (type in ('password', 'passkey', 'oidc', 'saml', 'userDirectoryV2', 'managedByPalantir'));
create table if not exists authentication_provider_administration (
    provider_id text primary key references auth_providers(id) on delete cascade,
    realm text not null unique,
    enrollment_rid text not null,
    settings jsonb not null default '{}',
    category jsonb not null default '{"type":"userDirectoryV2","userDirectoryV2":{}}'
);
create table if not exists authentication_provider_groups (
    group_id uuid primary key references groups(id) on delete cascade,
    provider_id text not null references auth_providers(id) on delete cascade
);
