# approval task types

five task types used to invoke with `appliedActions: []`. `typedActionOf` in `server/services/approvals.ts` reads each payload into an action, and `execute` applies it on invoke. a failed action leaves the task `APPROVED` and answers 409 `Approvals:TaskRequestNotInvokable`, the same as a missing group.

## payloads

the field names come from the graphql request fields already listed in `approvals.ts` (`requestObjectFields` and `subRequestObjectFields`). no captured response shows the exact request body for these types, so the reader accepts the field on the subtask or on the request.

- `workspace:application-access` takes `application` (a rid) and `principal` (a user id, or `{ id }`). the grant is stored in the kv row `approvals/application-access` as application to principal ids, and `applicationAccessOf(application)` reads it. applied as `application:{application}:{principal}`.
- `multipass:user-intake-request` and `multipass:user-intake-request-v2` take `username`, with optional `displayName` and `email`. the user is created through `createUser` and then disabled, because the directory has no pending status. an admin enables it. a taken username fails the invoke. applied as `user:{username}`.
- `control-panel:register-subdomain` takes `subdomain` and `enrollment`. the row lives in kv `approvals/subdomains`, and `subdomainRegistrationOf(subdomain)` reads it. a name already registered fails the invoke. applied as `subdomain:{subdomain}`.
- `control-panel:patch-ingress` takes `enrollment` with `allowedCidrGroupsToAdd` and `allowedCidrGroupsToRemove`, plus the `allowedProxyProtocolCidrGroupsToAdd` and `allowedProxyProtocolCidrGroupsToRemove` pair. group entries may be ids or `{ id }` objects. the rows live per enrollment in kv `approvals/ingress`, and `ingressAllowlistOf(enrollment)` reads them. the `...ToUpdate` fields are not applied. applied as `ingress:{enrollment}`.

a payload without its required field, such as an application access with no principal, applies nothing and still completes with `appliedActions: []`.

## where the stores are read

- `control-panel.ts` answers `GET /subdomain/enrollments/{enrollmentRid}` (and `/top-level`), `GET /subdomain/{subdomain}` (a name or `ri.control-panel.main.subdomain.<name>`, 404 when unknown), `PUT /subdomain/by-rids`, and empty `pending-registration` lists from the subdomain store. a subdomain reads as `{ rid, name, enrollmentRid, creationTime, requestedBy, approvalTaskRid }`, a shape we picked because no captured response shows one.
- `GET /ingress/enrollment/{enrollmentRid}` now lists the enrollment's subdomains in `domains` and adds `ingressConfiguration: { allowedCidrGroups, allowedProxyProtocolCidrGroups, allowedCountries }`, field names taken from the `GqlIngressConfigChangeSubtaskApprovalRequest` fragment. groups read as `{ id, cidrs: [], comment: null }`. `GET /ingress/subdomain/{subdomainRid}` and `PUT /ingress/subdomains/by-rids` return the same configuration for the subdomain's enrollment.
- `canOpenApplication(app, user)` in `approvals.ts` reads the application access store. an application with no grants is open to everyone. once it has grants, keyed as `ri.workspace.main.application.<app>` or the bare app name, only admins, granted users and members of granted groups can open it. `server/index.ts` checks it before serving `/workspace/<app>` and answers 403 otherwise. checked on 2026-11-26 against port 6306: after an approved grant on `sql-studio`, the admin and the granted user got 200 and another user got 403, and compass stayed 200.

## not done

- the control panel domain and ingress pages query these through GraphQL, which is not wired to the stores.
- grants do not hide the app from the client's app list, because the bundles show no application restriction union to answer with.
