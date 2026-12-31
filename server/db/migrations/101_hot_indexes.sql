create index if not exists sessions_expires on sessions (expires_at);
create index if not exists group_members_user on group_members (user_id);
create index if not exists files_transaction on files (transaction_rid);
create index if not exists transactions_dataset_branch on transactions (dataset_rid, branch_id, status);
create index if not exists eula_acceptances_user on eula_acceptances (user_id);
create index if not exists kv_namespace_updated on kv (namespace, updated_at desc);
