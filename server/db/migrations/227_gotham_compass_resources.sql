create temp table gotham_file_kinds (kind text primary key, type text not null, field text not null, fallback text not null) on commit drop;
insert into gotham_file_kinds values
    ('maps', 'gaia-map', 'title', 'Untitled map'),
    ('graphs', 'otgraph-otgraph', 'title', 'Untitled graph'),
    ('dossiers', 'dossier', 'title', 'Untitled dossier'),
    ('boards', 'workbench-board', 'name', 'Untitled board'),
    ('documents', 'document', 'title', 'Untitled document'),
    ('sheets', 'sheet', 'title', 'Untitled sheet'),
    ('decks', 'deck', 'title', 'Untitled deck'),
    ('rooms', 'war-room', 'title', 'Untitled room');

insert into resources (rid, name, type, parent, created_by, created_at, updated_at, metadata)
select rid, case when n > 1 then base || ' (' || n || ')' else base end, type, 'ri.compass.main.folder.home', created_by, created_at, updated_at, '{}'::jsonb
from (
    select
        'ri.gotham-artifact.0-0.' || k.type || '.' || g.id as rid,
        b.base,
        k.type,
        coalesce(g.created_by, '78cdaabc-5f0d-49d8-a4c1-5251f635f027') as created_by,
        g.created_at,
        g.updated_at,
        row_number() over (partition by b.base order by g.created_at, g.id) as n
    from gotham_items g
    join gotham_file_kinds k on k.kind = g.kind
    cross join lateral (
        select left(replace(coalesce(nullif(trim(g.data ->> k.field), ''), nullif(trim(g.data ->> 'type'), '') || ' sheet', nullif(trim(g.data ->> 'object'), ''), k.fallback), '/', '-'), 200) as base
    ) b
    where g.id not like 'ri.%'
) named
on conflict (rid) do nothing;

update gotham_items g
set id = 'ri.gotham-artifact.0-0.' || k.type || '.' || g.id
from gotham_file_kinds k
where k.kind = g.kind and g.id not like 'ri.%';
