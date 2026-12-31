# saas connectors

a declarative rest source engine, 61 concrete saas sources built on it, inbound webhook listeners and outbound exports. every source registers as a connector kind, so it works with the existing `/fossantir/api/connectors` routes, the extract runner and the data connection source type list.

the engine is `server/lib/saas-engine.ts`. tokens and the authorization code flow are in `server/lib/saas-oauth.ts`. source definitions are in `server/lib/saas-sources.ts`, `server/lib/saas-sources-more.ts` and `server/lib/saas-sources-extra.ts`, collected by `server/lib/saas-registry.ts`. webhook listeners are `server/lib/saas-webhooks.ts`, exports are `server/lib/saas-exports.ts` and the routes are `server/services/connector-saas.ts`. the older `rest-api` kind is unchanged.

## the template

a source is a `SourceSpec`: a base url template, config fields, an `AuthSpec` and a `stream(ctx)` function that returns a `StreamSpec` for the chosen stream. `ctx` carries the config, the stream name and `since`, the stored incremental cursor. a stream spec holds:

- `path`, `method` set to GET or POST, `query`, `body` and `headers`
- `recordPath`, a json path with dots, `[0]`, `[*]` wildcards and `['quoted.key']`. `records(data)` replaces it when the response needs code, for example a sheet matrix.
- `pagination`: `offset` with an optional `template` for apis that put the position in a query string such as quickbooks, `page`, `cursor` in the query or the body, `last-id`, `next-url` with a json path to a url, `link-header`, or `custom` with a `next(data, info)` function that returns the next url, method and body, which snowflake partitions and dropbox continuations use. `stopWhen` ends paging on a response flag, `shortStops: false` keeps offset and page paging going past a short page.
- `incremental`: `{ field, param, format, initial }`. the largest `field` in a sync becomes the next `since`. builders can put `since` into a query string, a body or a soql or jql clause with `formatSince`, which knows `iso`, `epoch`, `epoch-ms`, `date`, `jql` and `soql`.
- `map` per record, where returning null skips the record, `drop` for top level keys, `key` for merging, `failIf` for apis that answer 200 with an error body.

responses are parsed by content type or by `format`: json, ndjson, csv with `delimiter`, xml and multipart. xml becomes objects with namespaces stripped, attributes as `@name` and mixed text as `#text`, so `recordPath` works on it like on json. a multipart response becomes `{ parts: [{ headers, body }] }`. a stream can send `bodyFormat` json, form or multipart.

records are flattened like the `rest-api` kind: nested objects become `a_b` columns, arrays become json strings.

## auth

`authType` per connector: `none`, `bearer`, `api-key`, `basic`, `oauth2-client-credentials`, `oauth2-refresh`, `jwt-bearer`, `aws-sigv4`. each source declares which modes it accepts and the default. the api key header name, prefix or query name comes from the source and can be overridden with `apiKeyName` and `apiKeyIn`. basic auth fills the username from a template such as `{email}/token`.

oauth2 tokens are cached until a minute before expiry, shared between concurrent requests, refreshed once on a 401, and a rotated refresh token is saved as an encrypted credential and used for the next refresh, also after a restart. secret fields (`token`, `password`, `clientSecret`, `refreshToken`) must be secret references like `env:NAME` or `cred:connector/id`, exactly like the other connector kinds.

`jwt-bearer` signs an RS256 assertion and exchanges it for an access token, the way google service accounts work. give it `serviceAccountJson` as a secret reference to the downloaded key file content, or `clientEmail` and `privateKey`, plus optional `subject` for domain wide delegation. `aws-sigv4` signs each request with `accessKeyId`, `secretAccessKey`, optional `sessionToken`, `region` and the service the source declares. any source can also present a client certificate with `clientCert`, `clientKey` and an optional `caCert`, all secret references, which is how mtls works.

the authorization code flow is two admin routes:

- `POST /fossantir/api/connectors/saas/oauth/start` with `{ source, clientId, clientSecret, scope?, redirectUri?, tokenUrl?, authorizeUrl?, config? }` returns `{ authorizeUrl, state }`. pkce S256 is always on.
- `GET /fossantir/api/connectors/saas/oauth/callback?code&state` exchanges the code, stores the refresh and access tokens as credentials and returns `{ refreshTokenRef, accessTokenRef, authType }`. states are single use and expire after 10 minutes.

the default redirect url is `{public origin}/fossantir/api/connectors/saas/oauth/callback`, register it with the provider or pass `redirectUri`. authorize urls and default scopes exist for salesforce, hubspot, jira, gitlab, google sheets, airtable, sharepoint and onedrive.

## rate limits and retries

429, 5xx, 408 and network errors are retried with exponential backoff. `retry-after`, as seconds or a date, and `x-ratelimit-reset` win over the backoff. a github style 403 with `x-ratelimit-remaining: 0` counts as a rate limit. when the wait is longer than `maxWaitMs`, 60 seconds by default, the sync fails with a `rate limited, retry after Ns` error instead of sleeping. `requestsPerSecond` spaces requests per origin, with sane defaults for slack, notion, airtable and hubspot. redirects are not followed, pagination links to another origin are refused, and private targets are blocked unless `FOSSANTIR_CONNECTOR_ALLOW_PRIVATE=1`.

## incremental sync

set `syncMode: incremental` on a stream that declares an incremental field. the cursor and the merged rows are stored in the postgres `kv` table under namespace `saas-state`, keyed by a hash of the source, the stream and the non-secret config. because the connector framework replaces the dataset on every sync, the pull returns every row seen so far, merged by `key`, which defaults to `id`. sources that list newest first set `incremental.descending`: the walk stops at the first record older than the stored cursor, and a run cut short by `maxPages` keeps the old cursor and saves where it stopped, so the next run resumes there and only then moves the cursor to the newest record it saw. stripe uses this.

## sources

streams per source are listed by `GET /fossantir/api/connectors/saas/sources`. the config field `stream` picks one, `baseUrl` overrides the host, for github enterprise, self managed gitlab or tests.

| id | streams | notes |
| --- | --- | --- |
| salesforce | any sobject, defaults for Account, Contact, Opportunity, Lead, Case, User, Task, Campaign | soql, `soql` and `where` config, `nextRecordsUrl`, incremental on SystemModstamp |
| hubspot | contacts, companies, deals, tickets, products, line_items, quotes, calls, emails, meetings, notes, tasks, owners | list endpoint, search endpoint once incremental |
| zendesk | tickets, ticket_events, users, organizations, groups, ticket_fields, brands, macros, views, sla_policies | incremental export with `start_time`, token basic auth |
| jira | issues, projects, users, boards | enhanced jql search with `nextPageToken` |
| github | repos, issues, pulls, commits, stargazers, releases, contributors, workflow_runs, labels, milestones, members | link header paging |
| gitlab | projects, groups, users, issues, merge_requests, commits, pipelines, branches, tags | `private-token` header |
| slack | channels, users, messages, usergroups | `ok: false` becomes an error, `oldest` incremental |
| google-sheets | values, sheets | first row is the header, oauth refresh, bearer or api key |
| airtable | records, tables | `fields` merged into the row, formula filter incremental with `modifiedField` |
| notion | database, search, users, blocks | property values flattened to plain columns |
| stripe | 14 list endpoints | `starting_after` paging, newest first walk down to the stored `created` cursor |
| shopify | orders, customers, products and 6 more | link header paging, `updated_at_min` |
| servicenow | any table | encoded queries, `sys_updated_on` incremental |
| odata, sap-odata | any entity set | v4 `@odata.nextLink` and v2 `d.__next`, sap adds `sap-client` and defaults to v2 |
| graphql | one query | relay cursors in `variables.after`, `errors` raise |
| sharepoint, onedrive | sites, lists, items, files, libraries, recent, shared | microsoft graph, client credentials or refresh |
| rest-template | one request | the raw template, `pagination` and `incremental` as json config |
| linear, asana, pagerduty, intercom, pipedrive, okta, mailchimp, twilio, sentry, freshdesk, confluence, bitbucket, clickup, woocommerce | see the catalog | |
| zoho-crm | leads, contacts, accounts, deals and 7 more modules | `Zoho-oauthtoken` prefix, ascending by `Modified_Time`, filtered client side |
| quickbooks | 14 entities | query api with `startposition` paging through the offset template, `MetaData.LastUpdatedTime` incremental |
| xero | contacts, invoices, payments and 10 more | `xero-tenant-id` header, `pageSize` paging where xero supports it |
| netsuite | suiteql, 10 record types | `Prefer: transient`, offset paging, `links` dropped |
| workday | workers, report | the report stream reads a raw report as json, csv or xml |
| google-analytics | report, dimensions, metrics | ga4 `runReport` rows become columns, offset paging in the body, service account jwt by default |
| google-ads | campaigns, ad_groups, ads, keywords, campaign_performance, query | gaql through `googleAds:search`, `pageToken` in the body, developer token header |
| meta-ads | campaigns, adsets, ads, adcreatives, insights | token in the query, `paging.next`, `updated_time` filter |
| mixpanel | events | raw export as ndjson, one row per event with its properties as columns |
| segment | sources, destinations, warehouses, tracking_plans, users, labels | cursor paging with `pagination.count` |
| amplitude | events_list, cohorts, annotations, taxonomy_events | api key and secret key as basic auth |
| datadog | monitors, dashboards, incidents, users, hosts, slos, downtimes | api and application key headers, json api attributes flattened |
| snowflake-rest | query, tables | sql api statement, every result partition, values typed from the row type |
| box | items, users, groups, events | offset paging, event stream position, client credentials with a subject |
| dropbox | files, shared_links, account | `list_folder/continue` through custom paging |
| google-drive | files, drives, permissions | `pageToken` paging, `modifiedTime` incremental |
| dynamics-365 | 11 dataverse tables, custom | odata next links, `modifiedon` incremental, per table primary keys |
| marketo | emails, programs, forms, landing_pages, lists, campaigns, leads | `success: false` becomes an error, offset and `nextPageToken` paging |
| braze | campaigns, canvases, segments, events, content_blocks, email_templates | page paging from zero, `last_edit.time[gt]` incremental |
| klaviyo | profiles, lists, segments, campaigns, flows, metrics, templates, events | json api attributes flattened, `revision` header, filter incremental |
| greenhouse | candidates, applications, jobs, offers, users and 5 more | empty basic password, link header paging, `updated_after` |
| bamboohr | directory, report, time_off_requests, fields, users | basic auth with the key and `x` |
| square | customers, payments, refunds, locations, orders, catalog, team_members | cursor paging for get and post |
| sendgrid | lists, segments, singlesends, templates, suppression_bounces, suppression_blocks | `_metadata.next` and offset paging |
| calendly | event_types, scheduled_events, members | `pagination.next_page`, start time incremental |
| typeform | forms, responses | `after` token paging through custom paging |
| smartsheet | sheets, rows | cell values keyed by column title |
| zoom | users, meetings, recordings, groups | server to server `account_credentials` grant, `next_page_token` |

routes `POST /fossantir/api/connectors/saas/sources/{id}/test` and `/preview` take `{ config }`, resolve secrets and return a one record check or a one page schema preview.

## webhooks in

`POST /fossantir/api/connectors/saas/listeners` with `{ name, provider, secretRef?, signatureHeader?, maxEvents? }` creates a listener and returns its public url `/fossantir/hooks/{id}`. without a `secretRef` a secret is generated, stored as a credential and returned once. providers: github, gitlab, stripe, shopify, slack, hubspot, zendesk, jira, `hmac-sha256` and `token`. `GET /listeners`, `GET /listeners/{id}/events` and `DELETE /listeners/{id}` are admin only.

the hook url is the one route in this area that skips login, since providers cannot send a session. every delivery needs a valid signature, is rate limited per listener and ip, is capped at 1 MB, is deduplicated by the provider delivery id, and a slack url verification challenge is answered. events are kept in the `kv` table, the newest `maxEvents` per listener, 5000 by default. the `webhook-events` connector kind turns them into a dataset with `seq`, `delivery_id`, `event_type`, `received_at` and `payload_*` columns.

## exports out

`POST /fossantir/api/connectors/saas/exports` with `{ name, datasetRid, target }` stores a definition, `POST /exports/{id}/run` reads the dataset and posts it. the target takes `url`, `method` as POST, PUT or PATCH, and `format`, one of `json-array`, `json-object` with `wrapKey`, `ndjson`, `per-row` or `template` with `{{column}}` placeholders. it also takes `batchSize`, `columns`, the same auth fields as a source and an optional `signingSecret` that adds an `x-fossantir-signature: sha256=...` header. each request carries an idempotency key made from the body hash. a failed request after retries stops the run and the response says how many rows went out. the last 20 runs are kept on the definition. secrets in a target must be references.

## data connection

`GET /magritte-coordinator/api/source-store/sources/types` now lists every registered connector kind next to `directory`, and the extract runner accepts any of these ids as `kind`. the client chunks for the data connection source screens are still missing from the corpus, so the list is not browser verified.

## screen

`/workspace/fossantir-connections` has a sources panel under the connections table, built in `web/saas-sources.tsx`. new source lists every kind with a search box, renders the config fields from the kind, stores secret fields as encrypted credentials and sends only the reference, and has test, preview and create. the table lists sources with status, row count and dataset rid, and the refresh button syncs into the dataset. it was driven end to end in headless chromium against a mock api: test, preview, create, sync.

## tests

`server/test/saas-engine.test.ts` covers paging, backoff, auth, oauth and incremental against a mock server. `server/test/saas-sources.test.ts`, `saas-sources-more.test.ts` and `saas-sources-extra.test.ts` exercise every source against mocked http. `server/test/connector-saas.test.ts` covers the routes, signatures for each provider, the listener to dataset path, the oauth code flow, exports and the data connection type list.

## left

- only `last-id` paging supports a resumed newest first walk, so greenhouse, which lists by id, can skip rows when a run is cut short by `maxPages`
- xero, workday, google analytics and google ads have no incremental mode, and zoho filters by `Modified_Time` on the client after reading the whole module
- marketo's token request is sent as a form post, the docs only show a get, so that part is unverified
- access tokens are cached in process memory only, only rotated refresh tokens are persisted
- sources were written from the public api documentation and tested against mocks, not against live accounts
