update gotham_items g
set data = (g.data - 'object' - 'objectType' - 'notes') || jsonb_build_object(
    'objects', case when coalesce(g.data ->> 'object', '') = '' then '[]'::jsonb else jsonb_build_array(g.data ->> 'object') end,
    'content', coalesce(
        case when jsonb_typeof(g.data -> 'content') = 'array' then g.data -> 'content' end,
        (
            select coalesce(jsonb_agg(jsonb_build_object('type', 'p', 'spans', jsonb_build_array(jsonb_build_object('text', p))) order by n), '[]'::jsonb)
            from (
                select trim(part) as p, n
                from regexp_split_to_table(coalesce(g.data ->> 'notes', ''), E'\n{2,}') with ordinality as t(part, n)
            ) parts
            where p <> ''
        )
    )
)
where g.kind = 'dossiers' and jsonb_typeof(g.data -> 'objects') is distinct from 'array';
