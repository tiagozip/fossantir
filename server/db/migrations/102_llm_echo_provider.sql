alter table llm_providers drop constraint if exists llm_providers_type_check;
alter table llm_providers add constraint llm_providers_type_check check (type in ('openai-compatible', 'anthropic', 'echo'));
