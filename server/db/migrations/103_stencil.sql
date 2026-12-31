create table if not exists stencils (
    rid text primary key,
    owner_id text not null,
    document jsonb not null,
    updated_at timestamptz not null default now()
);
create index if not exists stencils_owner_idx on stencils(owner_id);
create table if not exists stencil_binaries (
    artifact_gid text not null,
    hash text not null,
    content bytea not null,
    metadata jsonb not null,
    primary key (artifact_gid, hash)
);
