create table if not exists control_panel_domains (
    name text primary key,
    aliases jsonb not null default '[]',
    status text not null default 'CREATED',
    is_root boolean not null default false,
    migrated_at timestamptz,
    created_at timestamptz not null default now()
);
insert into control_panel_domains (name, is_root) values ('localhost', true) on conflict do nothing;
