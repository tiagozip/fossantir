create table if not exists gotham_unfurl_cache (
    url text primary key,
    value jsonb,
    expires_at timestamptz not null
);
create index if not exists gotham_unfurl_cache_expires on gotham_unfurl_cache (expires_at);

create table if not exists gotham_chat_files (
    id text primary key,
    channel text not null,
    name text not null,
    type text not null,
    size integer not null,
    data bytea not null,
    created_by text,
    created_at timestamptz not null default now()
);
create index if not exists gotham_chat_files_channel on gotham_chat_files (channel);

create temp table gotham_chat_file_moves on commit drop as
select
    m.id as message_id,
    f.ord,
    gen_random_uuid()::text as file_id,
    m.data->>'channel' as channel,
    coalesce(nullif(f.value->>'name', ''), 'file') as name,
    coalesce(nullif(lower(split_part(substring(f.value->>'data' from 6), ';', 1)), ''), 'application/octet-stream') as type,
    decode(split_part(f.value->>'data', ',', 2), 'base64') as data,
    m.created_by,
    m.created_at
from gotham_items m
cross join lateral jsonb_array_elements(case when jsonb_typeof(m.data->'files') = 'array' then m.data->'files' else '[]'::jsonb end) with ordinality as f(value, ord)
where m.kind = 'messages'
    and m.data->>'channel' is not null
    and f.value->>'data' like 'data:%;base64,%';

insert into gotham_chat_files (id, channel, name, type, size, data, created_by, created_at)
select file_id, channel, name, type, octet_length(data), data, created_by, created_at
from gotham_chat_file_moves;

update gotham_items m
set data = jsonb_set(m.data, '{files}', (
    select jsonb_agg(
        case when mv.file_id is null then f.value
        else jsonb_build_object('id', mv.file_id, 'name', mv.name, 'type', mv.type, 'size', octet_length(mv.data)) end
        order by f.ord)
    from jsonb_array_elements(m.data->'files') with ordinality as f(value, ord)
    left join gotham_chat_file_moves mv on mv.message_id = m.id and mv.ord = f.ord
))
where m.kind = 'messages' and m.id in (select message_id from gotham_chat_file_moves);
