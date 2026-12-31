create table if not exists gotham_public_links (
	rid text primary key,
	kind text not null,
	token text not null unique,
	snapshot jsonb not null,
	image bytea,
	created_by text not null,
	created_at timestamptz not null default now(),
	published_by text not null,
	published_at timestamptz not null default now(),
	expires_at timestamptz not null
);

create table if not exists gotham_public_link_views (
	id bigserial primary key,
	token text not null,
	rid text not null,
	ip text not null,
	user_agent text not null default '',
	viewed_at timestamptz not null default now()
);

create index if not exists gotham_public_link_views_rid on gotham_public_link_views (rid, viewed_at);
