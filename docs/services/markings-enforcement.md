# markings enforcement

markings on a resource are now checked when a dataset is read through the data proxy.

## model

`server/lib/markings-enforce.ts` holds the logic.

- `markingsOf(resourceRid)` returns the marking ids applied to a resource or any ancestor in the compass tree. A marking on a project or folder applies to everything below it.
- `markingsHeldBy(principalId)` returns the stored markings a user or group may use. A user also holds what their groups hold. The access lists are the ones edited through `/multipass/api/authz/markings/access/update`.
- `missingMarkings(user, rid)` returns the marking ids the user lacks. The organization marking is always granted, and deleted markings are not enforced.
- `assertMarkingAccess(user, rid)` throws `MarkingAccessError` with the missing ids.

## enforcement switch

`FOSSANTIR_ENFORCE_MARKINGS` defaults to on. Set it to `false`, `0` or `off` to disable. A dataset with no markings, direct or inherited, is never affected.

## endpoints

`POST /multipass/api/authz/markings/access/principals` returns, per requested principal id, the `markingIds` it holds, their `categoryIds`, and `hasHiddenMarkingIds: false`.

`/foundry-data-proxy/api/dataproxy/datasets/{rid}/...` answers 403 with `Default:PermissionDenied` on csv and csvs dumps, previews, file listings, file reads and downloads, the html export, and queries by `datasetRid`. The error parameters are `resourceRid`, `missingMarkingIds` and `markingIds`.

## not covered

- writes through the data proxy are not gated.
- `/dataproxy/tables` and sql over datasets do not check markings yet.
- the marking applying and removal UI in Compass does not write `Resource.markings` yet, so markings only reach a resource when it is set directly.
