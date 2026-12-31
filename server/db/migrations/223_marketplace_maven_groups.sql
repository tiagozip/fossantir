CREATE TABLE IF NOT EXISTS marketplace_maven_groups (
    marketplace_rid text PRIMARY KEY,
    maven_group text NOT NULL UNIQUE
);
