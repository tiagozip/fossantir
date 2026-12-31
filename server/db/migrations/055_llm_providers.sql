create table if not exists llm_providers (
  id text primary key,
  name text not null,
  type text not null check (type in ('openai-compatible', 'anthropic')),
  base_url text not null,
  api_key text,
  key_hint text,
  models jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
