# widget registry sets

`server/services/widget-registry-sets.ts` owns `/widget-registry/api/widget-sets`. The manifests, sandboxes and scope routes stay in `widget-registry.ts`.

## endpoints

- `POST /widget-sets` creates a set, `GET` and `PUT /widget-sets/{rid}` read and update it, `PUT .../api-access` stores the access settings.
- `POST` and `GET .../releases`, `GET` and `DELETE .../releases/{version}`, `PUT .../releases/bulk-delete` with `versions`, and `PUT /widget-sets/releases/bulk`.
- `POST` and `GET .../widgets`, `GET .../widgets/{widgetRid}`, `GET .../widgets/id/{widgetId}`, `DELETE .../widgets/{widgetRid}` and `GET .../widgets/{widgetRid}/releases[/{version}]`.
- `GET /widget-sets/parent/{widgetRid}` returns the owning set, and `PUT /widget-sets/parent/bulk`, `widgets/bulk`, `widgets/id/bulk` and `widgets/releases/bulk` look several up.

## inferred shapes

Request bodies are stored as given and the list and bulk wrappers (`releases`, `widgets`, `widgetSets`) are inferred, not captured. A release is keyed by set rid and version. Widget release views add `widgetRid` and filter explicit release `widgetRids` membership; older releases with no membership list remain set-wide. Bulk release requests support `{widgetRid, widgetSetVersion}` filtering, and missing individual widget releases return 404. Bulk deletion removes only selected versions.

`server/test/widget-registry-operations.test.ts` exercises access settings, widget and release lookups, bulk filtering, and deletions using created sets, widgets, and two distinct releases. `server/test/widget-registry-contract.test.ts` repeats these behaviors with complete relative Conjure paths so the operation coverage scanner recognizes all 17 previously untested operations. Traced reads use shared persistent maps; updates and deletions write PostgreSQL. The traced contract test passes with 20 meaningful assertions.
