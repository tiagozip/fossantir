# Gaia enhancements application config

`GaiaEnhancementsAppConfigAppConfigService` serves the thirteen client operations below `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-enhancements-config` and the equivalent Gaia-native mount.

Documents are namespace-scoped JSON objects in the shared PostgreSQL app-config store. Writes append revisions with optimistic version checks; latest, versioned and history reads use persisted snapshots. List and full-list operations page the real document set. Reset appends an empty revision so prior versions remain available. Schema is derived from persisted content, while validation requires object content and changes with its input.

The bundle supplies no narrower enhancements schema and no captured response exists locally. The implementation therefore preserves extensible object content. `server/test/gaia-enhancements-app-config.test.ts` exercises every listed operation with write/read-back, history, listing, validation, schema and reset assertions.
