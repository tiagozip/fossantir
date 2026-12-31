# WorkspaceUserSettingsService

Toggleable feature flags report the local catalog with the caller’s persisted choices overlaid on the defaults. Feature flag and track changes are scoped to the current user; the legacy user retains the old kv key. The test toggles a flag, checks another user is unaffected, and resets the original user.
