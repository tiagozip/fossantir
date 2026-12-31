# Apollo templates

All fourteen `ApolloTemplateService` operations are implemented at `/ai-fde/api/template/spaces`. Templates have generated IDs, names, configuration, versions and owners; list supports page size/token and batch-get filters IDs within a space. Owner/admin edit checks cover updates and deletion.

Applications materialize the template configuration with target overrides. Apply and update-applications store application configuration and template version, unapply changes its state, and application reads report persisted results. Field management finds active applications managing that field in the target space. Validation checks target-space types and stale versions against stored templates. `server/test/apollo-template.test.ts` verifies batch lookup isolation, owner editability, validation, and application lifecycle read-back across a configuration update.

Client bridge signatures were inferred from `06e3ed2002f7e423e7b4b0b0c1b0e78bb2b8eb94933987de6f718eeff411b928.js`. No captured Apollo response bodies exist. Request fields use local semantics: `name`, `templateIds`, `targetSpaceId`, `targetSpaceIds`, `version`, and arbitrary configuration. These templates are deployment configurations, separate from Foundry artifact templates.
