# Explorer ontology property tree

Scope: `/workspace/objectExplorer` property model, datatype glyphs, selection and access to existing filters. No shell geometry changes.

## Evidence

Direct source is G-Cloud 14 printed page 7, lossless image object 84, 1161 × 653. Public government PDF SHA-256: `23533b13280139049bc87ed9897ebd137119ba4e1e6ebfee375992120b3013b3`. See [frame](ref-gotham-explorer-look-frame.md), [detail](ref-gotham-explorer-look-detail.md), [states](ref-gotham-explorer-look-states.md) and [flows](ref-gotham-explorer-flows.md) for source URLs and remaining evidence limits.

The image establishes an Object properties parent, compact property-name rows with datatype glyphs, varying count/bar indicators and a selected Eye Color row. It does **not** establish click, expand, keyboard, filter-disclosure or persistence interactions. Local interactions below are accessible implementation choices, not claims about unseen Gotham gestures. Indicator aggregation semantics cannot be proved from the still; local tooltips explicitly define counts as populated values among the currently loaded results. Zero and false are populated; absent, null and empty strings are not. No reference names, counts or fake rows are installed in production.

## Implementation

`web/gotham/explorer-property-tree.tsx` derives every row from the current ontology type, including unique-valued and unpopulated properties previously excluded from facets. It reuses `propertyIcon`. Row selection is separate from object filtering and is retained per type for the current mount; an existing range/value path initializes selection when there is no explicit choice. Changing type remounts tree navigation and does not select an unrelated key.

Arrow keys, Home, End, Enter and Space provide tree navigation, collapse and activation with a roving tab stop. Selection remains visible in forced colors. Full property name and datatype are exposed via accessible names and native titles. Object types and Filter values use real native disclosures. Selecting a property opens Filter values; categorical and numeric filters, context menus, path updates and keyword search still use the original handlers. A selected property with no useful aggregate still has a filter surface rather than a disabled decorative row.

## Native paired measurements

Chromium, DPR 1, native 1161 × 653, production Source Sans fonts, pixelmatch threshold 0.1 with default antialias exclusion. `server/test/gotham-explorer-property-tree.test.ts` serves actual Explorer against deterministic civilian ontology HTTP responses. Set `EXPLORER_TREE_CAPTURE=/tmp/tree` to capture before, after and selected states. Baseline Explorer and stylesheet are loaded from `ef95bbd24` without modifying the worktree. A 32px blank shell spacer is present in both captures; these are component fixtures, not new authenticated full-app measurements. No screenshots are committed.

| Surface | Before | After resting | After selected Country, filter disclosure closed |
| --- | ---: | ---: | ---: |
| Native full fixed frame | 8.557% | 7.978% | 8.200% |
| Native left fixed frame x0/y74, 237×556 | 13.920% | 10.590% | 11.868% |
| Existing left-detail registration ref41/134, local1/32, 194×519 | 14.008% | 9.434% | 10.289% |
| Tree diagnostic ref41/134, local1/72, 194×360 | 15.856% | 12.862% | 14.347% |

Frame owner independently reproduced full/left and registered tree measurements and inspected the source, paired frames and diff. Header 8.797%, canvas 1.822%, path 7.229%, right 8.549%, footer 6.137%, seam/flat 0%, bottom 6.250% are unchanged. Different records, six rather than fifteen properties, count semantics, desktop wrapper and glyph rasterization remain visible. These results improve structure but do not satisfy strict 1:1 matching. The selected fixture row is Country, not a fabricated Eye Color property. Open filters, collapse, keyboard focus and empty states have no same-state reference: before/after product scores N/A, not zero.

## Verification

Initial focused production-component run: 3 tests, 16 assertions pass through the slot limiter. It writes a real filter path, reads the resulting table rows, clears, applies numeric bounds, switches ontology type, tests keyboard collapse/expand and roving focus, and checks unpopulated-property and forced-color state. A later run exposed fixture readiness racing ontology metadata (table rows may appear before metadata); the fixture now waits for the actual tree before asserting. The failure is not a weakened tree assertion. After that readiness correction, the final complete run passes all 3 tests / 16 assertions (76.81s including setup). Captured PNG bytes are identical to the measured pair after group semantics were changed to a native fieldset; selected-state capture is also unchanged. Biome 2.3.6 reports no errors (shared stylesheet/runtime has 40 existing warnings), and pairwise merge-tree checks with all four Explorer owner branches are clean.

The follow-up adds first-letter keyboard navigation, narrows the tree by matching property names, keys or datatypes, exposes per-property coverage via `aria-description`, omits expansion attributes when an object type has no properties, and avoids sentinel-key collisions in roving focus state. When a query matches no metadata, the tree remains available for keyword searches over object values. Expanded focused verification passed 3 tests / 36 assertions, covering count/bar updates, keyword-filter count updates, context-menu filtering, selection restored from a URL filter path, long-label ellipsis without row overflow, empty-property types, `Home`/`Space` collapse/expand, and forced-colors selection and coverage bars.

Authenticated Chromium smoke against an isolated, demo-seeded PostgreSQL database loaded the actual `inv_people` ontology, selected Nationality, narrowed eight results to two with Norway, updated the populated count to two, then switched to Organizations and loaded its distinct tree. No console errors or stub calls were observed. This separate live after-only diagnostic measured 8.843% full and 10.920% left at rest, 8.405% full and 11.171% left with Nationality selected and Norway applied. Do not compare these numbers as a pair against the mounted baseline above.

Disclosure test adaptations from all four Explorer owners are integrated without dropping existing assertions. In detached compositions the owner runs verified categorical filter/pivot (1 test / 11 assertions), reloaded range (1 / 9), three-viewport range frame (1 / 51), mounted detail (8 / 69), authenticated detail disclosure (1 / 3), and facet/column/chart focus cases (4 / 17 on states with closing-trigger guards `761e9398d`/`8c32c494a`). Local multi-file reruns on this branch passed 3/3 tree tests (30 assertions) and 7/8 mounted-detail cases while the 8th Home-card case and range-frame hit 60-second host timeouts (0 assertion failures); `gotham-explorer-chart-remove-focus.test.ts` passed 3/4 (including the facet disclosure case) while the unrelated column-options Escape+Enter case requires states's closing-trigger guard `8c32c494a`. The private server, database and screenshot scratch were removed.

## Composition-safe keyboard activation

A further mounted regression reproduced composing Enter collapsing the Object properties parent, despite the tree-level navigation guard: child activation handlers execute before the bubbling guard. Parent and leaf activation now ignore `isComposing`, legacy keyCode229 and modified shortcuts; tree navigation also checks keyCode229. The focused regression failed with expanded=false before the patch and passes after it. All four tree cases pass together (56 assertions), including subsequent ordinary Enter activation. Biome 2.3.6 passes both files. No paint changed; no public composing-state image is available, so its direct pixel comparison remains N/A.

## Final source recheck

Reopened the verified lossless source and regenerated native captures after adding the empty ontology type and long-label fixture. Focused tree verification passes again (3 tests / 36 assertions); capture-only verification passes separately (1 test). The unchanged final resting and selected renderer reproduces the after values above. The baseline shifts slightly because its visible type list now includes the additional fixture type: full 8.589% → 7.978% (8.200% selected), left 14.103% → 10.590% (11.868% selected), left-detail 14.162% → 9.434% (10.289% selected), tree-360 15.909% → 12.862% (14.347% selected). These are a new matched-fixture baseline, not a paint regression or an improvement to the previously recorded after image.

An isolated 182×17 selected-row diagnostic, reference46/235 versus local6/118, differs by 25.436%. The selected Country name and count differ from the reference Eye Color row; its position differs as well. This diagnostic is not hidden by the larger pane score and cannot honestly be declared matched. No source-data substitution or arbitrary glyph shrinkage was retained to suppress differing text pixels.

The scoped directly pictured inventory is Object properties heading, datatype/name rows, count/coverage indicators and selected Eye Color row. The still shows no open property menus, dialogs, popovers, tooltips, loading/error/empty/hover states or input gestures. Those local controls remain evidence-limited Blueprint/accessibility choices rather than inferred product interactions. Renewed exact web queries for Object Explorer + Object properties + Eye Color / Properties 332 produced no further same-state source: two provider requests failed, one returned Foundry property/docs/API material rather than a modern Gotham tree capture. Four sibling merge-trees remain clean; scratch was removed. Strict visual completion remains false for the pictured residuals.
