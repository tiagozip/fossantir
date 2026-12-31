# Walkthrough service

The existing `/aip-assist/api/walkthroughs` service uses the shared walkthrough store and Compass resources. Creation and update now wait for the existing Postgres KV writer before answering. Definition, metadata and bulk metadata reads load the persisted definitions from `aip-assist/walkthroughs`, with the existing seeded/resource fallback.

Covered operations: `POST /walkthroughs`, `GET /walkthroughs/{walkthroughRid}`, `GET /walkthroughs/{walkthroughRid}/metadata`, and `POST /walkthroughs/bulk-metadata`. Updates answer 404 for a rid that is not a walkthrough and 400 without a complete definition. Bulk requests accept `walkthroughRids` (also `rids`) and return a `results` map omitting unknown IDs. Definitions retain localized name/description, steps, assets, settings and icon. Metadata is a projection of the stored definition.

The client contract comes from the WalkthroughService bridge calls in the frontend corpus; there are no captured walkthrough bodies. Tests in `server/test/walkthroughs.test.ts` create a definition, read its steps and metadata, update it, and assert the refreshed definition and filtered bulk result.
