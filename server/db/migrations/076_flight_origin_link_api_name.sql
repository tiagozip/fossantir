update link_types
set metadata = jsonb_set(metadata, '{oneApiName}', '"originAirport"')
where id = 'flight-origin-airport' and metadata->>'oneApiName' = 'origin';
