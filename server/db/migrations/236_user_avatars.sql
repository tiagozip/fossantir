create table if not exists user_avatars (
	user_id uuid primary key references users (id) on delete cascade,
	image bytea check (octet_length(image) <= 1048576),
	content_type text check (content_type in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
	hash text,
	claim_url text,
	updated_at timestamptz not null default now(),
	check ((image is null) = (content_type is null) and (image is null) = (hash is null))
);
