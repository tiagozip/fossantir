# foundry templates

`foundryTemplatesApi` maps to `/foundry-templates/api`. the contract comes from the `TemplatesService` conjure client in the templates app bundle (`e0111997...js`), reached through `bridge.call("TemplatesService", ...)`. the same client exposes `TemplatesEntityMigrationService`, `TemplatesApolloService` and `TemplatesAutomationService`. the codex time-series `TemplateService` is a different service and is not served here. `/workspace/templates` has a captured shell in `server/shells/templates.html`; a Playwright smoke check on port 6239 confirms that it loads with no page or console errors and no `foundry-templates` stubs, though workspace GraphQL requests can be aborted when the browser closes.

The module is `server/services/foundry-templates.ts`. template manifests and deployment configuration live in postgres (`templates_manifests`, `templates_configs` from `075_templates.sql`), and deployed instances live in `templates_instances` from `081_templates_instances.sql`. a template is a compass resource of type `template` registered under the folder chosen at creation, so `getResources` on a template rid works. deployed template roots are compass folders, and deployed artifacts are lightweight compass resource copies under that root.

## what is real

- `GET /templates/{rootRid}/preview-create-v2` returns `{ artifactPreviews }`, one `NEW` entry per non-folder resource under the root folder or project. `groupRid` equals `rid`. artifacts never carry issues and are always `deployable`.
- `POST /templates/create-v2` validates name (non-empty, at most 255 characters, unique in the parent folder, 409 otherwise), root and parent (folder or project, 404 otherwise) and that every preview rid lives under the root (400 otherwise). it stores version `1.0`, registers the `template` resource and returns the manifest metadata. previews with `isIgnored: true` are kept but excluded from the artifact list.
- `POST /templates/preview-update-created` returns a flat preview array against the live tree: `NEW`, `UNCHANGED`, `MODIFIED` (name or path changed) and `REMOVED`.
- `POST /templates/update-created-v2` stores a new manifest under the same template with the requested `templateVersion` (409 when the version exists) and an optional changelog entry.
- `GET /templates/{templateRid}/manifestsMetadata`, `/manifestsWithBlacklist`, `/manifestsAnyStatus`, `/manifests`, `/latestManifestMetadata` and `/manifestMetadata?templateVersion=` list manifest metadata. blacklisted versions are left out of `/manifests` and `/latestManifestMetadata`.
- `GET /templates/manifests/{manifestRid}`, `GET /templates/{manifestRid}/preview-deploy`, `POST /templates/preview-deploy-v2`, and the deployed preview variants return manifest previews with `resourcePreviews[].artifactManifest`, empty required inputs and excluded inputs.
- `POST /templates/get-deploy-plan` returns per-artifact actions (`DEPLOY_NEW`, `UPDATE_EXISTING` or `EXCLUDED`) and preserves submitted artifact mapping overrides.
- `POST /templates/deploy`, `/deploy-async`, `/deploy-async-v2` and `/create-deployed-instance-from-existing-resources` create a deployed instance. they create an installation root folder under `parentRid`, copy included manifest artifacts as compass resources under that root unless an override maps the artifact to an existing rid, persist artifact mappings and return the deployed instance object with `SUCCESS` deploy state and `UNLOCKED` lock state.
- `POST /templates/update-deployed`, `/update-deployed-async`, `/sync-deployed`, `/sync-deployed-async` and `/upgrade-template-instances-to-target` update persisted instance metadata to a target manifest while preserving artifact mappings, lock state and the installation root. locked instances are skipped by bulk upgrade.
- deployed instance reads work: `GET /templates/deployed/{instanceRid}`, `/template/{templateRid}/deployed`, `/template/{templateRid}/instances/metadata`, `/manifest/{templateManifestRid}/deployed`, `/deployed/status`, activity logs, progress, build schedules and post-deploy result routes.
- `POST /templates/set-template-instance-lock-state` persists `LOCKED`/`UNLOCKED`. `POST /templates/set-deployed-resources-mutability-state` stores resource mutability state. entity migration preview resolves the deployed instance's mapped manifest artifacts; migrate and change-ontology-input persist the source-to-target ontology mapping on the instance in Postgres. The client sends arrays under `individualPreviewEntityMigrationRequests`, `individualEntityMigrationRequests`, and `individualChangeOntologyInputRequests`; the matching response arrays contain tagged per-instance results. Ontology type remapping beyond the instance's inputs is not yet implemented; resource modifications, input mapping and detection are described below.
- `GET /templates/{manifestRid}/changelogs` and `POST /templates/update-changelog-entry` read and write the markdown changelog.
- `POST /templates/{manifestRid}/blacklist/{true|false}` recalls or restores a version.
- `DELETE /templates/delete` removes a manifest. the template resource goes with its last manifest.
- `GET /templates/get-template-configuration-for-template/{templateRid}` and `POST /templates/update-template-configuration-for-template` persist `deploymentConfiguration` (`automatedUpgradesEnabled`, `allowMajorVersionChanges`, `allowDowngrades`, `ignoreDeployedResourcesModifications`, `ignoreResourcesInMutableState`).

## shapes inferred

manifest metadata fields read by the client: `templateManifestRid`, `templateRid`, `templateVersion`, `rootRid`, `importedByUserId`, `importType`, `importedAtTimestamp`, `isBlacklisted`, `artifactManifestRids`, `requiredInputArtifactRids`. the changelog entry has `templateManifestRid`, `markdownContent`, `userId`, `timestamp`, `updatedByUserId` and `updatedAt`. a template preview entry's `artifactManifest` has `artifactRid`, `displayName`, `groupRid`, `relativePath` and `dependencies`. deployed instances include both `templateManifestRid` and the client typo `templateManfiestRid`, plus `instanceRid`, `templateRid`, `rootRid`, `templateVersion`, `artifactMappings`, `excludedInputs`, `excludedArtifacts`, `mappedInputs`, `deployState`, `lockState`, `inputSourceFolders` and `inputPlaceholdersFolder`.

## not implemented

- deployment only materialises compass resource copies. there is no type-specific install engine for datasets, pipelines, ontology resources or schedules; copied resources do not clone backing data or compute definitions.
- required inputs, create parameters, dependency graphs and per-artifact issues are empty or stored metadata only.
- `TemplatesApolloService.generate-template-bundle` still returns the 404 `FoundryTemplatesService:EndpointNotFound` body.

## r11 additions

- `POST /templates/create-unmapped-input-datasets` creates placeholder datasets (resource, master branch, optional schema) under `rootFolderRid` and returns `createdDatasets` keyed by input rid.
- `POST /templates/get-deployable-artifacts-given-exluded-artifacts[-v2]` computes excluded and deployable artifacts from the manifest. `POST /templates/validate-input-mapping` returns `mappingIsValid` when input and mapped resources exist and share a type. `POST /templates/detect-existing-resources` matches artifacts to resources under the installation root by relative path and type and returns `detectedOverrides`, `artifactsForWhichNoResourceWasDetected`, `artifactsRequiringManualOverride`. `POST /templates/external-resources/{rootRid}` returns the requested rids that live outside the root.
- `POST /templates/preview-multi-deploy`, `/multi-deploy` and `/multi-deploy-v2` take `deployRequests` and preview or deploy each one. `/update-deployed*` and `/sync-deployed*` accept a bare request or `{updateDeployedTemplateRequest}`, create missing artifact copies and keep existing mappings. `postDeployActions[].buildDatasetsAction` starts a build2 run per dataset and stores the build rids in `templates_post_deploy_results`, read back by the post-deploy result routes. schedule and workbook post-deploy actions are not executed yet.
- `POST /templates/set-template-instance-input-source-folders` and `/input-placeholders-folder` validate folders and persist them. `/set-deployed-resources-mutability-state` merges `resourcesMutabilityStates` and returns them. `/get-deployed-resources-modifications` diffs deployed resources against the manifest (`Resource renamed`, `Resource deleted`).
- `GET/POST` instance configuration is stored in `templates_instance_configs`. `DELETE /templates/delete-instances` removes instances (and with `deleteResourceAction: DELETE` the installation tree) and returns per instance `SUCCESS` or `FAILURE`.
- `GET /templates/{manifestRid}/export` returns a gzip archive holding `manifest.json`, `POST /templates/import?parent=` reads it into a new template under the parent, and `POST /templates/restore` clears the blacklist flag. the archive layout is ours because no captured export exists.
- `get-template-instance-operation-progress` reports processed over total artifacts from the instance mappings, and `get-task-progress` reads a build2 run by build or job rid, such as a post-deploy result. deploys finish synchronously, so there is no background task queue. `buildSchedulesForDeployedTemplateInstance` returns scheduler schedules whose rid is a mapped resource.
- deployment only materialises compass resource copies. there is no type-specific install engine for datasets, pipelines, ontology resources, schedules or post-deploy actions; copied resources do not clone backing data or compute definitions.
- upgrades preserve user data by leaving existing artifact mappings in place, but they do not diff, merge or rewrite the underlying deployed resource content.
- required inputs, input placeholder folders, input source folders, create parameters, dependency graphs and per-artifact issues are empty or stored metadata only.
- export, import, restore and delete-instances still return a Conjure endpoint-not-found body. no captured successful response bodies exist for those operations.

## TemplatesApolloService

`POST /templates/generate-template-bundle` accepts `{templateRid, templateManifestRid}` and returns a gzip-compressed tar archive as `application/octet-stream`, matching the client's `.tgz` download convention. It verifies that the stored manifest belongs to the submitted template. `manifest.json` contains manifest metadata, changelog and all non-ignored artifact descriptors with relative paths. This is a portable metadata bundle, not a clone of dataset contents or type-specific definitions (those remain an installation-engine gap).

`server/test/templates.test.ts` creates a manifest, downloads and opens the real archive with `Bun.Archive`, checks the gzip signature and artifact descriptors, and rejects mismatched identifiers. The operation traces shared manifest-store memory.

`POST /templates/upgrade-template-instances-to-target` takes `{ templateRid, targetTemplateManifestRid, templateInstanceRidsToUpgrade, allowMajorVersionsChange, allowDowngrades, upgradeFailedInstances }` and returns `{ deployedTemplateInstancesToUpgrade }`. It skips locked instances and needs write access on each instance's root folder. `ignoreDeployedResourcesModifications` and `ignoreResourcesInMutableState` have no effect, because we do not track those modifications.
## access and client fields

a manifest rid is authorized against the template it belongs to, and an instance rid against its root folder. reads need read access and changes need write access. lists and status leave out installations whose root the caller cannot read.

- `GET /templates/deployed/{rid}` includes `inputs`, `postDeployActions`, `resourcesMutabilityStates` and `lastUpdatedTimestamp`. status includes one `deployResponses` entry per artifact.
- activity logs are stored per change with the previous and resulting version.
- `preview-sync-deployed-v2` and `preview-update-deployed-v2` use the installed manifest when the request names none, which is how the client calls sync.
- `artifactOverrides` takes `{overriddenRid, ignoreExistingResource}`. `type: EXISTING` deploys into the parent folder itself, and deleting that installation removes only the resources it created.
- a locked instance refuses update and sync with `FoundryTemplates:TemplateInstanceLocked`.
