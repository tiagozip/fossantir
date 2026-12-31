# Experimental ontology usage

The usage service persists reported per-entity events and organization settings. Search filters by entity, day, user and usage type, aggregates per day and object type, and counts endpoint deprecations. User settings inherit organization settings. Action provenance status inspects locally defined action rules. Event and most response envelopes are inferred; the object-type usage and deprecation fields are used by the ontology client. This is a local event source, not a telemetry ingestion pipeline for every application.
