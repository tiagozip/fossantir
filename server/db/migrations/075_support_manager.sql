create table support_tickets (
	rid text primary key,
	subject text not null,
	description text not null,
	status text not null,
	created_by text not null,
	created_at timestamptz not null
);
