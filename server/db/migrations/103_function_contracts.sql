create table function_contracts (
    rid text primary key,
    api_name text not null unique,
    owner_id text not null,
    metadata jsonb not null
);

create table function_contract_specs (
    contract_rid text not null references function_contracts(rid) on delete cascade,
    version text not null,
    spec jsonb not null,
    primary key (contract_rid, version)
);
