# code templates

`/workspace/code-templates` is the "Developer Tools" template picker. step 1 lists templates in Pipelines, Functions and Analytics sections plus a "View all repository templates" button, a search box, a filter menu and a grid or list toggle. step 2 ("Configure and save") takes a name and a location, and has an advanced configuration panel for compute. the shell is `server/shells/code-templates.html`. the client is `b0ba1a41...js`.

## what the app calls

- `GET /repository-bootstrapper/api/templates` returns `{ parentTemplates, childTemplates }`. the client keeps a parent only when it has no children and `displayInFrontend` is true, and keeps a child when its own `displayInFrontend` is true. the section a template lands in comes from `repositoryCategory` (`PIPELINES`, `FUNCTIONS`, `ANALYTICS`). per-template platform tags, priority and layouts are built into the client.
- `GET /repository-bootstrapper/api/templates/{id}/file-templates` returns `{ templateFiles }`. `{id}` is a child id for child templates. each entry has `id`, `title`, `description`, `language` (`PYTHON`, `TYPESCRIPT`, ...), `fileExtension` and `recommended`.
- `PUT /repository-bootstrapper/api/templates/render-template-v2` takes `{ childTemplateId, templateFileId, resolvedVariables, ownerResourceRid }` and returns `{ sourceCode }`. it feeds the "Example code snippet" in the details panel.
- `POST /stemma/api/repos` creates the repository, then `POST /repository-bootstrapper/api/repos/{rid}/bootstrap` with `{ parentTemplateId, childTemplateIdsByPath, templateTokens }` writes the initial files. a child is selected by `childTemplateIdsByPath` values, for example `{ "transforms-python": "python" }`.
- when the code-workspaces app is registered the client opens python transforms, typescript functions and python functions as a VS Code workspace. the button reads "Open in VS Code", creates a `CODE` container, version and deployment through `/foundry-container-service/api`, and navigates to `/workspace/code-workspaces/{containerRid}`. jupyter creates a `JUPYTER` container the same way.
- graphql: `ConfigureAndSaveStepPanelFolderResourceQuery`, `GetNameValidInLocationQuery`, `ConfigureAndSaveQuickSaveLocationsQuery`, `WorkspaceComputeResourcesSelectorQuery`, `CuratedExamplesSectionQuery` and `CuratedExamplesSectionRemoteMarketplaceQuery`.

## templates served

| parent | child | section | files written |
| --- | --- | --- | --- |
| `jupyter-workspaces` | none | Analytics | `flights.csv`, `flights.ipynb` |
| `transforms` (hidden) | `python` | Pipelines | `transforms-python/` package named after the repository, a pipeline, an example `transform_df`, a test |
| `typescript-functions` | none | Functions | `functions-typescript/` with `package.json`, `tsconfig.json`, `src/index.ts` |
| `python-functions` | none | Functions | `python-functions/` package with a `greet` function |

bootstrap rejects an unknown template with 400, a repository that is not a code repository with 404, and a repository that already has files with 409. a parent with children and no matching child id is 400. every bootstrap writes one initial commit and records the template configuration that the repository branch query reads. state is in memory like the rest of the code service.

pipeline builder and AIP logic are "no code" templates. the client builds their links itself and the pages open in their own apps with the name and parent folder in the query string.

## fixes in this pass

- the configure step crashed with `Cannot read properties of undefined (reading 'reduce')`. the stored text for `ConfigureAndSaveStepPanelFolderResourceQuery` and `RunningWorkspacesQuery` had a trimmed `ResourcePathResource` fragment. the client's fragment selects `ancestors` through `PathSegmentResource`, and the path component maps over it. the stored text now matches the client.
- opening advanced configuration crashed on `containerProfileFamilies.codeWorkspaces`. the gateway now resolves `containerResourcesConfiguration` and `containerProfileFamilies` with one profile, one cpu and 8 GiB.
- after creating a workspace the code-workspaces page failed with an error screen. container versions had no `image`, `container` or `runtime`, and deployments had no `gitStatus.head.commitish`, so the outdated-version banner and the branch controls threw. versions now resolve as `ContainerVersion` and a deployment resolves its latest version and `refs/heads/master` as head.
- the catalog only offered jupyter, so the Pipelines and Functions sections listed no code templates and file-template requests for the other ids returned 404.
- the location "Select" dialog crashed due to a module mismatch in the patch (`c372753` instead of `372753`). it now opens correctly to pick a destination folder.
- the curated examples cards now render using `CuratedExamplesSectionQuery` and open the marketplace details dialog.
- the example code snippets are now rendered using syntax highlighter chunks.
- workspaces no longer open with "No notebook runtime is attached to this deployment" because the container service now provides a local notebook runtime for both Jupyter and VS Code workspaces.

## verification

headless chromium against a fresh database walked every section, the search box, the filter chip, the details panel, the configure step, the name validation message, the back button and the no-code links. it created a jupyter, a python transforms, a typescript functions and a python functions repository through the UI, then reloaded each workspace page without errors. `server/test/code-templates.test.ts` covers the catalog, the bootstrap rules, snippet rendering, the configure query and the version and git head shapes.

