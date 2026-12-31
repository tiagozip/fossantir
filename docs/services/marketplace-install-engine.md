# marketplace install engine

`server/services/marketplace-install.ts` exports a block engine next to the existing example installer. a block set version is a list of blocks, each with a `kind` (`dataset`, `folder`, `objectType`, `action`), a `spec`, an optional `sourceRid` and optional `dependsOn` block ids. versions are registered in memory with `registerBlockSetVersion(productId, version)`; the shipped example products still use the older `installPackage` path.

## install

`installBlockSet(productId, versionId, projectRid, inputs, options)` does the following.

- declared `inputs` (`dataset` or `folder`, each with the `sourceRid` the blocks refer to) must be mapped by the caller to existing resources of that kind, otherwise the call fails with `InputNotProvided` or `InputInvalid` before anything is created.
- blocks are ordered topologically from `dependsOn` plus every `parent`, `dataset` and `objectType` reference in a spec. a reference must be an input or another block's `sourceRid`. cycles fail with `DependencyCycle`.
- every created resource gets a fresh rid. `remaps` maps each source rid to the new rid, or to the caller's rid for inputs, and specs are resolved through it. datasets get a master branch and schema, object types are rows in `objectTypeDefs`, actions go through `modifyOntology`.
- any thrown error (including the `inject` test hook) undoes every change in reverse order. the result reports `failed` for the block that threw, `rolledBack` for blocks that had been applied and no installation is stored.
- on success an `Installation` with an `engine` state (per block status, hash, rid and resolved spec) is stored in the `marketplace-installs` kv.

## upgrade

`upgradeInstallation(rid, versionId, options)` resolves the new version with the stored remaps and diffs each block by the hash of its resolved spec. added blocks are created, changed blocks are updated in place, and the whole step is rolled back if one fails. dataset schemas are merged by column name, so columns are never dropped, and a resource is renamed only if the user did not rename it. blocks missing from the new version are handled last: object types and actions are deleted, datasets and folders are detached and kept, and their rids are returned in `detached`.

## uninstall

`uninstallInstallation(rid)` deletes owned object types and actions. a dataset is deleted only if it has no transactions or files and nothing outside the install uses it, otherwise it is detached. a folder is deleted only if it ends up empty. `previewUninstall(rid)` returns the same plan as `resourcesToDelete` and `resourcesToDetach`, and the existing `/block-set-installation/{rid}/uninstall` routes use both for installations that have engine state.

map and graph blocks create a map through `MapServiceV2` and a graph through `GraphServiceV2`. an upgrade replaces a map definition only when the installed map still matches what the previous version installed (compared by canonical hash), so a map the user edited is left alone. graphs are replaced on every upgrade. uninstall deletes both.

## routes

- POST `/marketplace/api/block-set-installation/engine/install` with `{productId, versionId, projectRid, inputs, installationSuffix}` returns the engine result, status 400 when it failed.
- POST `/marketplace/api/block-set-installation/{rid}/engine/upgrade` with `{versionId, inputs}` returns the engine result.

## not done

- block set versions come from packaged products only, and the client install wizard still goes through `installPackage`.
- datasets are created empty, object type blocks store the dataset schema as properties and actions have no parameters or rules.
- link types and notepads are not blocks.

Install automation settings are persisted per installation RID. The marketplace route uses the client’s `{ settings }` envelope; the legacy `/automation` aliases retain their flat body.

Automatic upgrade status now derives an `automationDisabled` constraint from persisted installation settings. Resume enables upgrades and records its timestamp.
