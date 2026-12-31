# repository bootstrapper

`repositoryBootstrapperApi` maps to `/repository-bootstrapper/api` in `docs/reference/endpoints.json`.

the service implements repository bootstrapping for code templates (jupyter workspaces, python transforms, typescript functions, python functions). see `docs/apps/code-templates.md` for how the `/workspace/code-templates` app drives these endpoints.

## endpoints

- `GET /templates` returns `{ parentTemplates, childTemplates }` from a lazily initialized PostgreSQL KV catalog. File-template metadata shares that catalog.
- `GET /templates/{id}/file-templates` returns `{ templateFiles }` for a given template.
- `PUT /templates/render-template-v2` takes `{ childTemplateId, templateFileId, resolvedVariables, ownerResourceRid }` and returns `{ sourceCode }` to populate example code snippets. Existing repository owners supply the project path and package name; the dummy owner used by the picker renders the example defaults.
- `POST /templates/render-template` previews the same generated source without committing. `PUT /templates/render-template` writes it into the owner repository in an actual git commit. Named resolved variables substitute `{{name}}` placeholders when present.
- `POST /repos/{rid}/child-templates` accepts `{ childTemplateIdsByPath, templateTokens, branch }`, adds generated files to the selected branch without overwriting existing files, commits them, and merges the stored child template configuration. Currently the local child catalog contains Python transforms. The path map selects child templates; custom relocation and arbitrary template tokens are not implemented.
- `POST /repos/{rid}/bootstrap` takes `{ parentTemplateId, childTemplateIdsByPath, templateTokens }`. it writes the initial files for the selected template to the repository and records the configuration so `stemma` queries can return it.
- `GET /repos/{rid}/pythonLibraries` reads the selected branch commit and returns normalized dependency names in `{ libraryNames }`.
- `GET /repos/{rid}/pythonVersion` reads runtime manifests and returns `{ pythonVersion }`, null if undeclared.
- `GET /repos/{rid}/taskRunnerEnabled` derives `{ taskRunnerEnabled }` from CI or Makefile presence.
- `GET /repos/{rid}/canAllowlistPythonVersion` returns `{ canAllowlist }` based on Python files and the persistent allowlist setting.
- `PUT` and `DELETE /repos/python-allowlisted/{rid}` change `pythonAllowlisted` through the existing repository metadata store.
- `GET /repos/pythonReposUnderInterventionWithPriority/{name}` filters repository settings by `pythonIntervention` and returns matching repository rids.
- `POST /repos/upgrade-metadata/all` accepts a repository-rid array or `{ repositoryRids }` and returns computed metadata by rid, excluding unknown repositories.

RepositoryMetadataService has eight traced, passing operations in `server/test/repository-metadata-operations.test.ts`. All read or write the existing PostgreSQL repository tables. The bundle confirms branch query arguments and the library/task-runner envelopes; allowlist, intervention and batch response shapes are locally inferred because no captured bodies exist.

requests for unknown endpoints under `/repository-bootstrapper/api/` return 404 with `errorCode: "NOT_FOUND"` and `errorName: "RepositoryBootstrapper:EndpointNotFound"`.

`GET /repository-bootstrapper/api/templates` returns the parent and child templates from the PostgreSQL catalog, seeding it from built-in templates on the first read. The catalog test checks that subsequent calls reflect persisted changes.

## default empty repository template

the built-in Empty repository template in the code creation wizard uses Stemma's empty commit and push sequence instead of `bootstrapRepo`. see `docs/apps/code.md`.

`/validate/create-block-version` and `/validate/create-block-version-for-repo` validate referenced Compass resources and persisted repository commits.
