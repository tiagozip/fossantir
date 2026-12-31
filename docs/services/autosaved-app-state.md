# Autosaved app state

`AutosavedAppStateService` uses `/hubble-server/api` (the client constructs it with `hubbleApi`). Both POST operations are implemented: `/autosaved/{sessionId}/{secureStateId}/{version}` and `/autosaved/get/{sessionId}/{secureStateId}/{version}`.

States are persisted independently by the full locator in the existing PostgreSQL kv store. Saving returns `{locator}`. Loading returns `{type: "success", success: {state: {locator, state, metadata}}}`, as consumed by the client's `extractLoadedState`. Metadata records the creator and timestamp. Missing locators return 404, including a mismatched secure state id; previous versions are preserved. Versions must be nonnegative safe integers; malformed versions return 400. No response capture exists, and latest-version fallback is not implemented.

Tests: `server/test/autosaved-app-state.test.ts` verifies version isolation, secure locator matching, overwrite behavior, and creator/timestamp metadata.
