create table if not exists test_logins (
    test_id text primary key,
    provider_id text not null references auth_providers(id) on delete cascade,
    realm text not null,
    value jsonb not null
);
create index if not exists test_logins_provider on test_logins(provider_id);
