# marketplace packaging

the producer side of Marketplace: turning a set of resources into a versioned block set. the graph logic lives in `server/lib/marketplace-package.ts` and the routes in `server/services/marketplace.ts` under `/marketplace/api/packaging/`.

## block graph

`buildManifest(resources, roots)` walks dependencies from the roots and emits one block per reachable resource.

| kind | dependencies followed |
| --- | --- |
| dataset | none, its schema is the block signature |
| objectType | backingDatasets, linkTypes, actions, functions |
| linkType | objectTypes |
| action | objectTypes, functions |
| function | objectTypes, datasets |
| workshopModule | objectTypes, actions, functions |
| pipeline | inputDatasets, outputDatasets |

each block has an id `block:<rid>`, one output shape `<kind>:<rid>`, and inputs that list the output shapes of its dependencies. a resource with `external: true` is not packaged. it becomes an input shape of the whole block set, and the installer supplies it. cycles are allowed, the walk tracks visited resources.

the manifest hash is a sha256 over canonical JSON (sorted keys) of the input shapes and the blocks, so resource order in the request does not change it.

validation errors come back as 400 `MarketplacePackaging:InvalidResources` with `parameters.errors`: `MISSING_DEPENDENCY`, `UNKNOWN_ROOT`, `NO_ROOTS`, `UNKNOWN_KIND`, `DUPLICATE_RID`.

## version bumps

the new manifest is compared to the previous version.

| change | bump |
| --- | --- |
| first version | 1.0.0 |
| block removed, output signature field removed or retyped, new set input | major |
| block added, signature field added, new block input, set input removed | minor |
| anything else that changes the hash, such as a rename | patch |
| identical hash | rejected with 409 `NoChanges` |

## routes

all under `/marketplace/api/packaging`.

- `POST /products` with `{ name, id?, marketplaceRid? }`, 201, 409 if the id exists
- `GET /products`
- `GET /products/{id}`
- `POST /products/{id}/versions` with `{ resources, roots }`, 201 with the version and manifest
- `POST /products/{id}/versions/from-project` with `{ projectRid }` reads the project's direct children and packages them. datasets carry their master schema, an `opus-map` carries its stored definition and a `vertex-graph` carries its `subGraphs` and `graphState`. every child is a root. a project without a change answers 409 `NoChanges` like the inline route, and a missing `projectRid` answers 400 `ProjectRequired`
- `GET /products/{id}/versions`
- `GET /products/{id}/versions/{version}/manifest`

products are stored in the `kv` table under namespace `marketplace-packaging`. `map` and `graph` are resource kinds with no dependencies. a content change in a map or graph keeps every signature, so it is a patch version.

every new version is also registered with the install engine as a block set version under the product id and `versionId` (`<product>-<version>`). the engine asks `marketplace.ts` to register all stored versions before an install or upgrade, so packaged versions survive a restart. dataset blocks become empty datasets with the packaged schema, and map and graph blocks become new resources with the packaged content.

## not covered

the client's own `BlockSetService` calls (`createBlockSetVersionV2`, `finalizeBlockSetVersionV2`, the pending-version endpoints) are not implemented. these routes are our own shape, so a follow-up should map the client contract onto the same library. the project route resolves datasets, maps and graphs only. object types, link types, actions and functions still have to be passed inline.
