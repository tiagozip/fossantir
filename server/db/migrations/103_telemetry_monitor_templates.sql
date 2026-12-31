create table telemetry_monitor_templates (
    rid text primary key,
    producer_id text not null,
    template jsonb not null
);

create index telemetry_monitor_templates_producer_idx on telemetry_monitor_templates (producer_id);
