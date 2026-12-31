create table if not exists eula_agreements (
	id text primary key,
	title text not null,
	content text not null,
	version text not null,
	active boolean not null default true,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

create table if not exists eula_acceptances (
	agreement_id text not null references eula_agreements(id) on delete cascade,
	user_id uuid not null references users(id) on delete cascade,
	accepted_at timestamptz not null default now(),
	version text not null,
	primary key (agreement_id, user_id)
);

insert into eula_agreements (id, title, content, version)
values ('fossantir-local-eula', 'fossantir local terms', 'Use this local fossantir instance according to your organization policies.', '1')
on conflict (id) do nothing;
