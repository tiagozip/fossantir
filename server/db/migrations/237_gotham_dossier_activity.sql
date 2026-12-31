create table if not exists gotham_dossier_threads (
    id uuid primary key,
    dossier_id text not null,
    body text not null,
    author_id text not null,
    created_at timestamptz not null default now(),
    resolved_at timestamptz,
    resolved_by text
);
create index if not exists gotham_dossier_threads_dossier on gotham_dossier_threads (dossier_id, created_at, id);

create table if not exists gotham_dossier_replies (
    id uuid primary key,
    thread_id uuid not null references gotham_dossier_threads(id) on delete cascade,
    body text not null,
    author_id text not null,
    created_at timestamptz not null default now()
);
create index if not exists gotham_dossier_replies_thread on gotham_dossier_replies (thread_id, created_at, id);

create table if not exists gotham_dossier_activity_events (
    id uuid primary key,
    dossier_id text not null,
    thread_id uuid not null references gotham_dossier_threads(id) on delete cascade,
    kind text not null,
    actor_id text not null,
    created_at timestamptz not null default now(),
    detail jsonb not null default '{}'::jsonb
);
create index if not exists gotham_dossier_activity_events_dossier on gotham_dossier_activity_events (dossier_id, created_at, id);

create table if not exists gotham_dossier_activity_reads (
    dossier_id text not null,
    user_id text not null,
    read_at timestamptz not null,
    primary key (dossier_id, user_id)
);
