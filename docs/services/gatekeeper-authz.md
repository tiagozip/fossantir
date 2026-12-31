# Gatekeeper authorization

`server/lib/authz.ts` is the one place that decides whether a principal may perform an operation on a resource. `server/services/gatekeeper.ts` only parses requests and formats responses; every batch, access, detailed access and shared operations endpoint under `/multipass/api/authz` calls into it. `fforms` still imports `operationsForResource` and `resolvePrincipal` from the gatekeeper module, which re-exports them.

## API

- `can(user, resourceRid, operation)` resolves to a boolean. `user` is a user id, a resolved principal, or undefined for the current user.
- `explain(user, resourceRid, operation)` returns the same decision with `via` (`disabled`, `admin`, `organization-role`, `grant`, `owner`, `default`, `denied`), the roles that matched, the rid where the grant list was found, and whether it was inherited.
- `operationsForResource`, `hasRequestedOperations`, `resolveRoles` and `effectiveRoleFor` are the synchronous building blocks the gatekeeper endpoints use.
- Both functions take an optional last argument to force strict or permissive mode, which the tests use.

## Resolution order

1. A disabled principal gets nothing.
2. An organization administrator gets `compass:manage` everywhere plus every admin operation.
3. The resource and its ancestors are walked from the resource upward. The first resource that has a role grant list decides. Grants match by user id, by group id through the principal's group membership, by the everyone group, or by the EVERYONE principal. All matching roles at that resource are unioned.
4. An empty grant list is an explicit removal: nothing is inherited past it.
5. Role ids map to operations. `compass:discover`, `compass:view`, `compass:edit`, `compass:manage` and `OWNER` use the built-in maps in `authz.ts`. Any other id is looked up in the custom roles stored by `roles2.ts` under `multipass-roles/state`.
6. Organization roles attached to the principal add their operations (from `lib/accounts.ts`) on every resource.

Groups are flat. The directory has no nested groups, so membership is one level.

## Enforcement flag

`FOSSANTIR_ENFORCE_AUTHZ` unset or anything other than `1` or `true` keeps the permissive defaults: a resource with no grants anywhere gives folders and projects `compass:manage`, gives creators `compass:manage`, gives everyone else `compass:edit`, and a requested non-compass operation is granted whenever the principal has any role.

With the flag on, a resource with no grants in its chain gives `compass:manage` only to the creator of the resource or of an ancestor reached before any grant list. Everyone else gets nothing, and an operation is granted only if a role, an organization role or admin status contains it.

## Not done

- Markings and organization membership are not part of the decision.
- Ancestors are followed through `Resource.parent`, so resources that only exist in other stores are treated as unknown and fall to the default.
- Other services do not call `can` yet, only the gatekeeper endpoints do.
