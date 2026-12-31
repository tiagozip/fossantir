create table ontology_entity_associations (
    ontology text not null,
    entity jsonb not null,
    resource jsonb not null,
    association jsonb not null,
    primary key (ontology, entity, resource)
);
