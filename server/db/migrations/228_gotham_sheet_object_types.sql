update gotham_items
set data = jsonb_set(data, '{objectType}', data -> 'type')
where kind = 'sheets' and coalesce(data ->> 'objectType', '') = '' and coalesce(data ->> 'type', '') <> '';

update gotham_items
set data = data || '{"statuses": {}}'::jsonb
where kind = 'sheets' and jsonb_typeof(data -> 'statuses') is distinct from 'object';
