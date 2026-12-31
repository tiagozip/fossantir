update gotham_unfurl_cache set value = (value #>> '{}')::jsonb where jsonb_typeof(value) = 'string';
