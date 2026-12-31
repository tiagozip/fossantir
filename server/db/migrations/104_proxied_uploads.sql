create table proxied_upload_parts (
    upload_token text not null,
    part_id integer not null,
    bytes bytea not null,
    etag text not null,
    created_at timestamptz not null default now(),
    primary key (upload_token, part_id)
);
create table proxied_uploads (
    upload_token text primary key,
    media_set_rid text,
    media_item_path text,
    transaction_id text,
    bytes bytea,
    etag text,
    created_at timestamptz not null default now(),
    completed_at timestamptz
);
