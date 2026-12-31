create table magritte_drivers (
    source_id text not null,
    coordinate text not null,
    archive bytea not null,
    primary key (source_id, coordinate)
);
