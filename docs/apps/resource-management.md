# resource-management

every page of the app lives under an enrollment rid: `/workspace/resource-management/ri.resource-policy-manager..resource-management-enrollment.fossantir/<page>`. the bare `/workspace/resource-management` route is redirected there by the client and lands on `overview`. the route is admin-only, see `ADMIN_PATHS` in `server/index.ts`.

## bare child paths

the client shows its own "Invalid URL" screen for a child path without the enrollment segment, such as `/workspace/resource-management/overview`. `server/index.ts` now redirects any `/workspace/resource-management/<page>` whose first segment is a lowercase slug to the same page under the enrollment rid, keeping the query string. paths that already start with `ri.` are left alone.

## pages

| page | state | backed by |
| --- | --- | --- |
| `overview` | renders with real data | `usage-aggregator.ts`, `admin-graphql.ts` |
| `analysis` | renders with real data, all four group-by modes, cost and usage | `usage-aggregator.ts` |
| `reports` | renders the quarterly report list | `usage-aggregator.ts` |
| `billing`, `usage-accounts`, `labels`, `aip-rate-limits`, `aip-spend`, `anomalies`, `budgets`, `queues`, `data-deletion` | stuck on "Loading Resource Management…" | lazy chunks missing from the bundle store |

the missing chunks are `d0c62df1…` (billing), `384ed3db…` (usage accounts), `b9ce8fd0…` (labels), `83d76d86…`, `14b48ebd…` and `da858b4d…` (AIP capacity), `4a6410bc…` (AIP spend), `3fa21e9d…` (anomalies), `4828bbf0…` (budgets), `7f25ae6e…` (queues), `410b5aa0…` (data deletion) and the shared `e87b7b1d…`. all of them are in `docs/reference/unfetchable-chunks.json`, so those pages cannot be finished from the server. the overview links to all of them, including data deletion.

## currency

the overview's spend chart reads the currency through `BillingMetadataService.getCurrentBillingMetadataForEnrollment` (`GET /usage-aggregator/api/billing-metadata/enrollment/{enrollmentRid}`). the client reads `invoiceConfig.currencyConfig`, and only accepts `{type: "ubp", ubp: {currency}}`. any other type is passthrough or unknown billing. without that field the overview showed "Unable to load currency unit". the handler now returns `{type: "ubp", ubp: {currency: "USD"}}` next to the older `invoiceConfiguration` key.

## browser check

a 2026-11-26 headless chromium pass on port 6505 logged in as an admin and opened every link on the overview page. `/workspace/resource-management/overview` redirected to the enrollment route. the overview showed "All usage $1,631.00 USD" with top usage accounts, projects, sources and resources. analysis and reports rendered with no page errors and no `[stub]` calls. the other pages failed only on the chunks listed above.

## tests

`server/test/usage-aggregator.test.ts` checks the billing metadata shapes, including `invoiceConfig.currencyConfig`. `server/test/resource-management.test.ts` checks the usage table model and the billing entity.
