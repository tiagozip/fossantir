# rebuilding missing shell chunks

Several app routes render their own UI but leave the workspace chrome half-mounted, because the chrome's
lazy webpack chunks (`NotificationListener`, `NotificationList`, `AipAssistRefactor`,
`AIPAssistWrapperInternal`, `ApplicationPortal`, `FavoriteSections`, the walkthrough entry and panel) were
never captured. Those chunk hashes 503 on the tenant and are listed in
`docs/reference/unfetchable-chunks.json`.

The chunk *content* is not lost, though. Webpack module ids are stable across Foundry's apps in this
corpus, so the same module (for example `107045` = `NotificationListener`) ships in dozens of other apps'
bundles. What differs between apps is only the *packing*: which module ids landed in which chunk id, and
which build variant of a shared dependency was used. So a missing chunk can be rebuilt by harvesting its
entry module plus the transitive closure of its `__webpack_require__` dependencies from other bundles,
and republishing them under the chunk id and jsonp global that the target app's runtime expects.

## how the builder works

`scripts/shell-chunks/build-chunks.cjs` does this per app:

1. Read the app's webpack runtime (`b.u=e=>({<chunkId>:"<sha256>"})[e]+".js"`) to get the chunk id → hash
   map, and the `else if(/^(…)$/.test(e))` short-circuit list of chunk ids the runtime treats as already
   loaded.
2. Scan the app's eager shell scripts (from `server/shells/<app>.html`, keeping only those that push to the
   app's own jsonp global — a shell also loads plugin bundles like `foundryCommentsHelperJsonpFunction`
   whose module ids live in a different numbering space) for
   `Promise.all([x.e("<id>"),…]).then(x.bind(x,<entry>))` groups whose entry module is one of the chrome
   components, and record which chunk ids in each group have no file in `bundles/frontend/`.
3. Build a module id → donor file index over every jsonp bundle in the corpus (cached in
   `server/data/cache/shell-chunk-index.json`).
4. Pick a *donor family*: the other app whose eager modules most often match the target app's byte-for-byte
   (scored by module length). Donor variants from that family are preferred, which keeps the shared
   dependency graph on one build.
5. Walk the entry module's `__webpack_require__(<id>)` calls to a fixpoint, scoring each candidate variant
   by the fraction of the names its referrers use that it really exports (`.d(t,{A:()=>…})` for ESM-ish
   modules, a property probe for CommonJS ones) and keeping the best. This matters: a first-wins variant
   produced `TypeError: (0, n.PH) is not a function`, and a boolean fit test picked the wrong `tslib`
   build and produced `TypeError: (0, n.__extends) is not a function`.
6. Skip dependencies the app's own eager scripts already define with the same export set, and alias the
   rest under a `"c<id>"` key so a different build of a shared module cannot clobber the app's own.
7. Renumber cross-numbering references. Two cases:
   - *Twins*: the donor's module id for a shared library may differ from the host's. If the app already
     ships a module with the identical export signature and a similar size, the reference is rewritten to
     the host's id instead of inlining a second copy. Without this, `react-redux` got packed twice and the
     second copy's `ReactReduxContext` was empty, giving
     `TypeError: Cannot read properties of null (reading 'store')`.
   - *DLLs*: `e.exports=n(<proxy>)(<innerId>)` reaches into a `window.foundry…Dll` bundle. Both the proxy
     module id and the DLL's internal id differ per variant, so the builder maps each DLL variant onto the
     one the app actually loads, matching modules by exact body, then by body with numbers blinded, then by
     position. Without this: `TypeError: e[i] is not a function` inside the DLL.
8. Emit `patches/<app>/<chunkId>.js` as a plain jsonp push against the app's own global, e.g.
   `(self.foundryDocIntelAppJsonpFunction=…).push([["86019"],{…}])`. Chunk ids that were in the same group
   but contributed nothing get an empty push so the runtime's load promise still resolves.

An app config can set `exportNames: { <entry>: "<name>" }` when the same module id means different things across the corpus. Module 234451 is `FavoriteSections` in some apps and a small helper exporting `b` in others, and picking the helper gave React error #306 on the linter screen, so the linter config pins the variant that exports `FavoriteSections`.
A donor's `@foundry/wizard` SLS asset module requires a webpack external (`e.exports=window.__<app>SlsAssetVariables`) whose id differs per app. The builder points that require at the host app's own external, otherwise the module logs four `Unable to retrieve __wizard_sls_asset_*__` console errors.

Missing CSS chunks are left alone: the runtime's `b.f.miniCss` gate only lists ids whose `.css` file is
already in the corpus.

An app config can also carry `synthesize: { <moduleId>: "<module source>" }`. The builder then seeds that entry with the given source instead of a donor and still resolves its dependencies. cipher-app uses it for module 692139, whose exports no bundle in the corpus provides, see [cipher-app.md](../apps/cipher-app.md).

## wiring

`server/lib/shell-chunks.ts` maps `<app> → { chunkId: sha256 }` and `shellChunkBundleAliases()` turns that
into the `BundleAlias` entries `server/index.ts` merges into `bundleAliases`, so a request for the missing
content-addressed name is served from `patches/<app>/<chunkId>.js`. This is the same mechanism as
`server/lib/compute-module-chunks.ts` and friends.

## verifying

`scripts/shell-chunks/verify.cjs <base> <user> <pass> <app> <route>` logs in, opens the route, clicks the
Notifications and AIP Assist sidebar entries, and asserts:

- no 4xx under `/assets/content-addressable-storage/`
- no page or console errors
- the root div has real content
- each panel click grows the DOM, i.e. the lazy component really mounted

It also reports which patched chunks the browser actually fetched, so a chunk that is never requested can
be dropped from the map.

## apps covered

| app | route | chunks rebuilt |
| --- | --- | --- |
| document-intelligence | `/workspace/document-intelligence` | 23086, 86019, 88525, 92582 |
| model-catalog | `/workspace/model-catalog` | 12877, 63993, 86019, 88525, 96855 |
| data-ingestion-app | `/workspace/data-ingestion-app` | 53707, 54748, 57735, 91423, 92582, 96855, plus a hand-written 58520 (`SplashPage`) |
| hyperauto | `/workspace/hyperauto` | 86019, 92582, 96855 |
| issues-app | `/workspace/issues-app` | 32903, 88525, 92582, 96855 |
| machinery-app | `/workspace/machinery-app` | 52499, 64172, 88525, 92582, 96855 |
| object-monitoring | `/workspace/object-monitoring` | 86613, 88525, 92582, 96855 |
| restricted-view | `/workspace/restricted-view/preview/<rid>` | 20592, 80138, 92582, 96855, 99731 |
| artifacts | `/workspace/artifacts` | 31131, 34043, 53707, 54748, 61986, 86019, 88525, 92582, 96855 |
| model | `/workspace/model/info/{model}` | 36171, 53707, 54748, 57735, 62288, 88525, 92582, 96855, plus the hand written 39788 |
| model-studio | `/workspace/model-studio` | 7410, 23542, 53707, 54748, 56484, 64172, 81343, 88525, 91180, 92582, 96855 (built, not yet browser checked) |
| ml | `/workspace/ml` | 1630, 77836, 88525, 92582, 96855 (built, not yet browser checked) |
| cipher-app | `/workspace/cipher-app/splash` | 31131, 38513, 53707, 54748, 57735, 80914, 86019, 88525, 92582 |
| foundry-rules | `/workspace/foundry-rules` | 28745, 53707, 54748, 57735, 66226, 86019, 96855 |
| linter | `/workspace/linter` | 24719, 31290, 37312, 53707, 54748, 56022, 57735, 70153, 76432, 86019, 88525, 92582, 96855 |
| model | `/workspace/model/info/ri.models.main.model.demo` | 53707, 54748, 57735 (FavoriteSections, entry 292249), 92582, 96855 |
| solution-design | `/workspace/solution-design` | 91423, 92582, 96855 |
| time-series-catalog-app | `/workspace/time-series-catalog-app` | 3022, 53707, 54748, 70281, 78157, 96855 |
| walkthroughs | `/workspace/walkthroughs` | 12877, 91423, 96855 |

## rebuilding

```
node --max-old-space-size=10240 scripts/shell-chunks/build-chunks.cjs <app>
```

The first run builds the module index over the whole corpus and takes a while; later runs reuse the cache.
