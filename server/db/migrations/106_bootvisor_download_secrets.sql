create table bootvisor_download_secrets (
    secret_hash text primary key,
    agent_id text not null,
    expires_at timestamptz not null
);
