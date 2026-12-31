# solution design

prefix `/solution-design/api`, registered as `solutionDesignApi` (`server/services/solution-design.ts`). endpoint config also advertises `/solution-design/ws`; no bundle path-specific frame contract was found, so `server/index.ts` upgrades it with the shared inert websocket shim that answers pings.

contracts come from `c7358ad2abcd556857d2969b99c2989926b212a8c5d5779a18596e8d9d0eabc3.js` (`SolutionDesignService`, `SolutionDesignAipService`, `SolutionDesignWorkstateService`) and `2fb48940f31f63a8931aea0373310b9408f4aac8902fada2c4054f806c769831.js` under `bundles/frontend/`.

implemented routes:

- `POST /diagram/create` accepts `compassParentRid` and `diagramMetadata`, validates the Compass parent folder/project, registers the diagram as a `solution-design-diagram` resource in Compass (`resources` and `viewedResources`), persists state via `kvWriter("solution-design", "state")`, and returns `{ createdDiagramRid, diagram, versionMetadata, version }`.
- `POST /diagram/update` accepts `diagram` (`{ rid, diagramMetadata }`), appends a new version snapshot, updates the Compass resource metadata, and returns `{ newDiagramVersion, version, diagram, versionMetadata }`.
- `GET /diagram/{diagramRid}` and `GET /diagram/{diagramRid}/{version}` return `{ diagram: { rid, diagramMetadata }, versionMetadata: { version, createdBy, createdAt } }`, syncing the latest version's `diagramMetadata.name` if the resource was renamed in Compass.
- `GET /diagram/{diagramRid}/versions` returns the version history array `[{ version, createdBy, createdAt }]` in descending order.
- `GET /patterns` and `GET /pattern/{patternRid}` return seeded reference architecture patterns (`Alerting Pipeline`, `Supply Chain Digital Twin`, `AIP Operational Triage Workflow`) with full `diagramMetadata` (`nodes`, `edges`, `diagramSettings`, `tags`).
- `POST /diagram/generate` and `POST /pattern/generate` build a pattern with `diagramMetadata` from a workflow description or prompt. only `/pattern/generate` adds it to the shared pattern list, because the client places a generated diagram on the caller's own canvas.
- `GET /diagram/marketplace/{marketplaceRid}/productVersionId/{productVersionId}` returns `[{ diagram, versionMetadata }]`, or an empty list when the product version packages no diagram.
- `GET`, `POST`, and `DELETE /diagram-workstate/{diagramRid}` read, save, and clear autosaved workstate drafts (`{ workstateDiagram, baseVersion }`).

Compass and GraphQL integration:

- `Resource["type"]` in `server/lib/store.ts` includes `"solution-design-diagram"`.
- `server/services/graphql-gateway.ts` maps `"solution-design-diagram"` to `["SOLUTION_DESIGN_DIAGRAM", "solution-design", "diagram", "diagram-tree", "SolutionDesignDiagram"]` with `typeLabels.SOLUTION_DESIGN_DIAGRAM = "Solution Design diagram"` and `openUrl = "/workspace/solution-design/${resource.rid}"`, so diagrams appear in the `/workspace/solution-design/splash` Recents/Favorites table (`SplashTableQuery`) and in `/workspace/compass` folders.
- `patches/solution-design-resource-title.js` supplies lazy chunk `82460` (`d31da405d0a8a1481c72ae987d48c870682fc3afa83950fc8bbfeb8330d86556.js`, module `563991` `ResourceTitleContainer`) for `self.foundrySolutionDesignAppJsonpFunction`, rendering the editable resource title, version selector (`v1`/`v2`), save status, and edit mode badge in the diagram header.

browser verification:

- `/workspace/solution-design` (`/workspace/solution-design/splash`): renders the Recents table with seeded diagrams (`Enterprise Ontology & Alerting Architecture` in `/Home/Demo Project` and `Supply Chain Digital Twin Architecture` in `/Home`), reference architecture pattern cards, and the "Browse all" reference diagram modal (15 patterns across Workflow, Industry, Technical, and Tutorial categories).
- `/workspace/solution-design/ri.solution-design.main.diagram.00000000-0000-4000-8000-000000000001`: renders the React Flow canvas with 8 nodes (`foundryComponentNodeType`, `groupNodeType`, `commentNodeType` with `OBJECT_TYPE_PROPERTY` and `GENERIC` attribute groups), 6 labeled edges, editable resource header, and Version History modal (`v2` Latest and `v1`).
- `/workspace/solution-design/new`: renders the editor and "Start with a reference example" pattern loader.
- `/workspace/compass/view/ri.compass.main.folder.home` and `Demo Project`: lists the seeded Solution Design diagrams and navigates to `/workspace/solution-design/:rid`.

## shell chunks and console errors

the three shell chunks the solution-design runtime (`bf9eae5387ee75f4a11e178f41b2c238223c1ab0dd50794bf3353fb1ea139b2b.js`) asks for are unfetchable, so `scripts/shell-chunks/build-chunks.cjs solution-design` rebuilds them from donor bundles the way [shell-chunks.md](../guides/shell-chunks.md) describes, with the hyperauto app as the donor family:

- 91423 (`184f9412…`) holds `NotificationListener` (107045) and `NotificationList` (699779), 84 and 91 modules.
- 92582 (`dfe8bc2e…`) holds `AIPAssistWrapperInternal` (19), 72 modules. `AipAssistRefactor` (673760) has no donor anywhere in the corpus, so its group is still not loadable, but the sidebar never opens it on load.
- 96855 (`1dfe7be9…`) is an empty push so the `NotificationListener` group resolves.

the files live in `patches/solution-design/` and are wired through `server/lib/shell-chunks.ts`.

two console errors came from the client itself, and `patches/client-config.js` handles both:

- quill's `Scroll` blot registers a no-op `DOMNodeInserted` listener, and chrome logs a deprecation error for every editor. the event no longer fires in chrome, so the shim drops `DOMNodeInserted` registrations.
- the built-in "Azure | Data Ingest" reference pattern ships a comment node whose description is plain `Alternative options`. quill normalizes it to `<p>Alternative options</p>` on mount, react-quill fires `onChange` before the parent's layout effect runs, and the `useEventCallback` guard logs an error. the data is inside the client bundle, so the shim filters that one message. seeded comment nodes from `server/services/solution-design.ts` are now stored as `<p>…</p>` so our own diagrams do not trigger it.

sweep on 2026-11-27, port 7423, fresh database: `/workspace/solution-design` and the seeded diagram route both report 0 chunk 404s, 0 console errors, 0 stubs and no failed requests. the splash shows the Recents table with `Enterprise Ontology & Alerting Architecture` and `Supply Chain Digital Twin Architecture` from `SplashTableQuery`, plus the pattern cards from `GET /patterns`. `server/test/solution-design-screen.test.ts` covers the comment html and the rebuilt chunk aliases.
