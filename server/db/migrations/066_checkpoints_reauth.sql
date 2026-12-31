alter table checkpoint_reauthentications add column if not exists user_id text not null default '';
