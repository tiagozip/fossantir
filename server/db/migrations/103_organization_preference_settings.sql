create table organization_preference_settings (
    organization text not null,
    app text not null,
    preference text not null,
    setting jsonb not null,
    primary key (organization, app, preference)
);
