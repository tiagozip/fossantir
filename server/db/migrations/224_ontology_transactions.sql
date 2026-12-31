create table if not exists ontology_transactions (
 transaction_id text primary key,
 created_by text not null,
 dry_run boolean not null,
 status text not null check (status in ('OPEN', 'COMMITTED')),
 edits jsonb not null default '[]',
 created_at timestamptz not null default now(),
 committed_at timestamptz
);
