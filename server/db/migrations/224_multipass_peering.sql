create table multipass_peering_entities (
 local_id text primary key,
 remote_id text not null unique,
 document jsonb not null
);
create table multipass_peering_realms (
 local_realm text primary key,
 remote_realm text not null unique,
 document jsonb not null
);
