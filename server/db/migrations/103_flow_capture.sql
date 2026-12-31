create table if not exists flow_captures (
  rid text primary key,
  metadata jsonb not null,
  content jsonb
);

create table if not exists flow_capture_attachments (
  rid text primary key,
  capture_rid text not null references flow_captures(rid) on delete cascade,
  kind text not null check (kind in ('image', 'audio')),
  data jsonb not null
);

create index if not exists flow_capture_attachments_capture_idx on flow_capture_attachments(capture_rid);
