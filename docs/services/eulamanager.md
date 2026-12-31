# eulamanager

`eulamanagerApi` maps to `/multipass-eula-user-manager/api/auth` in `docs/reference/endpoints.json`.

## endpoints

`GET /multipass-eula-user-manager/api/auth` lists active local agreements for the current user as a Conjure page:

```json
{
  "values": [
    {
      "rid": "fossantir-local-eula",
      "id": "fossantir-local-eula",
      "title": "fossantir local terms",
      "content": "Use this local fossantir instance according to your organization policies.",
      "version": "1",
      "accepted": false,
      "acceptedAt": null
    }
  ],
  "nextPageToken": null
}
```

`POST /multipass-eula-user-manager/api/auth/agreements/{agreementId}/accept` records the current user's acceptance in postgres and returns `{ "agreementId", "version", "acceptedAt" }`. Repeating the call updates the acceptance timestamp and keeps the row unique per user and agreement.

The trailing slash on the root list is accepted. Unknown paths and unsupported methods return HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "EulaManagerService:ResourceNotFound"`.

## storage

`071_eulamanager.sql` creates `eula_agreements` and `eula_acceptances`. The migration seeds one local agreement, `fossantir-local-eula`, so the page is no longer empty. Acceptance is keyed by `(agreement_id, user_id)` and is removed if the user or agreement is deleted.

## contract evidence and limits

Searches of all `bundles/frontend/*.js` found no `eulamanagerApi` reference, EULA Conjure service table, EULA request path, or agreement acceptance method. `server/captured/` has no response for this service. The about dialog in `948c97d462a3366781f4fea79cb256109aeb3cbe5453f1efed7ddaec5ea77bd1.js` links to `${rosettaApp}/legal/eula`, which belongs to a different application.

The list and acceptance shapes are local compatibility shapes until a client caller or captured response is found. No UI in the current bundle corpus has been found to call this service, so browser validation is limited to direct authenticated HTTP checks.

## validation

`server/test/eulamanager.test.ts` starts a private postgres database, logs in through `/login/password`, verifies the list contains the local agreement, posts the acceptance route, and verifies the next list marks that agreement accepted for the user. It also checks the service 404 shape.

To repeat the manual checks while the server runs:

```sh
curl -i -b "$COOKIE" localhost:6288/multipass-eula-user-manager/api/auth
curl -i -b "$COOKIE" -H 'content-type: application/json' -X POST localhost:6288/multipass-eula-user-manager/api/auth/agreements/fossantir-local-eula/accept -d '{}'
curl -i -b "$COOKIE" localhost:6288/multipass-eula-user-manager/api/auth/missing
```
