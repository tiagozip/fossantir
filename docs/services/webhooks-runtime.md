# webhooks runtime

the execution side of `webhooks` lives in `server/lib/webhook-runtime.ts`. it sends the outbound HTTP call for a stored webhook and records what happened. the management routes are in `server/services/webhooks.ts`.

## routes

- POST `/webhooks/{rid}/execute` takes `{inputs}` and returns one execution record. a failed outbound call still returns 200 with `status: "failed"` and an `error` string. unknown webhooks return 404, and inputs that are not an object or do not match the declared inputs return 400.
- GET `/webhooks/{rid}/executions` returns `{values, nextPageToken: null}` with the newest execution first. it keeps the last 100 executions per webhook.
- POST and PUT on `/webhooks` accept an optional `execution` object. it is validated before the record is written, and an invalid one returns 400 with the reason in `message`. PUT without `execution` keeps the stored spec. DELETE drops the spec and history.

these routes and fields are local inferences, like the rest of the webhook service. the corpus does not establish them.

## execution spec

every field is optional. without a spec the webhook POSTs the inputs as JSON to its stored URL.

- `method`: GET, POST, PUT, PATCH or DELETE. default POST.
- `url`: template for the target. default is the stored URL.
- `headers`: map of header names to templates.
- `body`: JSON template. a string that is exactly one token keeps its type, so `"{{input.quantity}}"` becomes a number.
- `inputs`: declared input names. when present, every name is required and no other name is accepted.
- `outputs`: map of output names to JSON paths such as `$.order.status` or `$.items[0].sku`. a missing path maps to null.
- `timeoutMs` (default 10000), `retries` (default 2) and `backoffMs` (default 250, doubled per retry).
- `signing`: `{secret, header?}`. the header defaults to `x-fossantir-signature` and carries `sha256=` plus the hex HMAC-SHA256 of the body.

templates use `{{input.name}}` and `{{secret.name}}`. secrets come from the credentials store under the `webhook-secrets` scope, through `putCredential("webhook-secrets", name, value)`.

## behavior

- 5xx responses and network errors retry with exponential backoff. 4xx responses and 3xx responses do not retry.
- redirects are not followed. a 3xx response is recorded as a failed execution.
- destinations that resolve to loopback, private, link-local, CGNAT, multicast or IPv4-mapped private addresses are refused before the request is sent. set `FOSSANTIR_WEBHOOK_ALLOW_PRIVATE=1` to allow them.
- secret values are replaced with `[redacted]` in the stored request and response snippets. request and response snippets are capped at 4096 characters.

## known gaps

- execution specs live in memory. a restart clears them, so the `Webhook` record in the store does not carry them yet. adding fields to the store and a migration would fix this.
- execution history lives in memory too, capped at 100 per webhook.
- the private address check runs a DNS lookup, then fetch resolves the host again. a host that changes its answer between the two lookups can still reach a private address.

## verification

`server/test/webhooks-runtime.test.ts` points webhooks at a local `Bun.serve` and covers the rendered request, output mapping, retry after a 503, retry exhaustion, timeout, the HMAC signature, the SSRF block, non-JSON output failure, input checks, missing secrets, history order, the 404 and 400 routes, and history cleanup on delete. `server/services/webhooks.test.ts` still covers CRUD.
