create temp table gotham_new_files (kind text, id text, data jsonb, created_at timestamptz, updated_at timestamptz, created_by text, name text) on commit drop;

insert into gotham_new_files
select 'shipments', 'ri.gotham-artifact.0-0.logx-board.' || gen_random_uuid(),
    jsonb_build_object('title', 'LogX board', 'stages', jsonb_object_agg(data ->> 'orderId', jsonb_strip_nulls(jsonb_build_object('stage', data -> 'stage', 'deliveredAt', data -> 'deliveredAt')))),
    min(created_at), max(updated_at), min(created_by), 'LogX board'
from gotham_items
where kind = 'shipments' and id not like 'ri.%' and coalesce(data ->> 'orderId', '') <> ''
having count(*) > 0;

insert into gotham_new_files
select 'detections', 'ri.gotham-artifact.0-0.maverick-review.' || gen_random_uuid(),
    jsonb_build_object('title', 'Detection review', 'images', jsonb_object_agg(data ->> 'imageId', coalesce(data -> 'boxes', '[]'::jsonb))),
    min(created_at), max(updated_at), min(created_by), 'Detection review'
from gotham_items
where kind = 'detections' and id not like 'ri.%' and coalesce(data ->> 'imageId', '') <> ''
having count(*) > 0;

insert into gotham_new_files
select 'clips', 'ri.gotham-artifact.0-0.fmv-clip.' || c.id,
    jsonb_strip_nulls(jsonb_build_object(
        'title', coalesce(nullif(trim(c.data ->> 'title'), ''), 'Untitled clip'),
        'sourceId', c.data -> 'sourceId',
        'start', c.data -> 'start',
        'end', c.data -> 'end',
        'object', c.data -> 'object',
        'annotations', coalesce((
            select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', a.id, 't', a.data -> 't', 'text', a.data -> 'text', 'by', a.created_by)) order by (a.data ->> 't')::numeric)
            from gotham_items a
            where a.kind = 'clips' and a.id not like 'ri.%' and a.data ->> 'kind' = 'annotation' and a.data ->> 'sourceId' = c.data ->> 'sourceId'
                and (a.data ->> 't')::numeric between (c.data ->> 'start')::numeric and (c.data ->> 'end')::numeric
        ), '[]'::jsonb)
    )),
    c.created_at, c.updated_at, c.created_by, left(replace(coalesce(nullif(trim(c.data ->> 'title'), ''), 'Untitled clip'), '/', '-'), 200)
from gotham_items c
where c.kind = 'clips' and c.id not like 'ri.%' and c.data ->> 'kind' = 'clip';

insert into gotham_new_files
select 'clips', 'ri.gotham-artifact.0-0.fmv-clip.' || gen_random_uuid(),
    jsonb_build_object('title', 'Notes on ' || (a.data ->> 'sourceId'), 'sourceId', a.data ->> 'sourceId',
        'annotations', jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', a.id, 't', a.data -> 't', 'text', a.data -> 'text', 'by', a.created_by)) order by (a.data ->> 't')::numeric)),
    min(a.created_at), max(a.updated_at), min(a.created_by), 'Notes on ' || (a.data ->> 'sourceId')
from gotham_items a
where a.kind = 'clips' and a.id not like 'ri.%' and a.data ->> 'kind' = 'annotation'
    and not exists (
        select 1 from gotham_items c
        where c.kind = 'clips' and c.id not like 'ri.%' and c.data ->> 'kind' = 'clip' and c.data ->> 'sourceId' = a.data ->> 'sourceId'
            and (a.data ->> 't')::numeric between (c.data ->> 'start')::numeric and (c.data ->> 'end')::numeric
    )
group by a.data ->> 'sourceId';

delete from gotham_items where kind in ('shipments', 'detections', 'clips') and id not like 'ri.%';

insert into gotham_items (kind, id, data, created_at, updated_at, created_by)
select kind, id, data, created_at, updated_at, created_by from gotham_new_files
on conflict do nothing;

insert into resources (rid, name, type, parent, created_by, created_at, updated_at, metadata)
select f.id,
    case when f.n + f.taken > 1 then f.name || ' (' || (f.n + f.taken) || ')' else f.name end,
    split_part(f.id, '.', 4), 'ri.compass.main.folder.home', coalesce(f.created_by, '78cdaabc-5f0d-49d8-a4c1-5251f635f027'), f.created_at, f.updated_at, '{}'::jsonb
from (
    select g.*, row_number() over (partition by g.name order by g.created_at, g.id) as n,
        case when exists (select 1 from resources r where r.parent = 'ri.compass.main.folder.home' and r.name = g.name) then 1 else 0 end as taken
    from gotham_new_files g
) f
on conflict (rid) do nothing;
