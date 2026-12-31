CREATE TABLE stream_views (
    view_rid TEXT PRIMARY KEY,
    dataset_rid TEXT NOT NULL,
    branch TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    settings JSON NOT NULL,
    archiving_schedule JSON,
    provenance JSON
);

CREATE TABLE stream_latest (
    dataset_rid TEXT NOT NULL,
    branch TEXT NOT NULL,
    view_rid TEXT NOT NULL,
    PRIMARY KEY (dataset_rid, branch)
);

CREATE TABLE stream_records (
    view_rid TEXT NOT NULL,
    partition_id INTEGER NOT NULL,
    record_offset INTEGER NOT NULL,
    value JSON NOT NULL,
    PRIMARY KEY (view_rid, partition_id, record_offset)
);

CREATE TABLE stream_partitions (
    view_rid TEXT NOT NULL,
    partition_id INTEGER NOT NULL,
    base_offset INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (view_rid, partition_id)
);
