# Bridge admin

All ten BridgeAdminService operations are served at `/chat-bridge/api/admin` and the operation inventory's `/ai-fde/api/admin` mount. The client contract is in `43df2b01...js`; the control panel calls `listBridgeAccountsV2({namespace})`. There are no captured success bodies for this service.

Accounts and gateways use the existing PostgreSQL kv store, isolated by namespace. Creates upsert by id without dropping unrelated entries. Lists support pageSize/pageToken and optional ids filtering. Deletes require explicit ids (also gatewayIds or bridgeAccountIds), preserving unrelated entries. Admin access is required. Existing response aliases are preserved for compatibility; record fields beyond ids remain inferred because the bundles contain no create caller.

`server/test/bridge-admin-ops.test.ts` exercises all ten listed routes through the router with scoped writes, updates, paging, filtering, reads and selective deletion, plus malformed requests and admin enforcement. A traced run verifies PostgreSQL activity for every operation. No remote gateway provisioning is attempted: these are local bridge configuration records.
