alter table action_records add column if not exists applied_by text;
alter table action_records add column if not exists side_effects jsonb not null default '[]';
