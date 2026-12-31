# Wire Titanium workspace config

`WireTitaniumWorkspaceConfigService` is mounted below `/ai-fde/api/v1/config`. Application metadata is initialized from the captured workspace metadata and persisted in the shared `workspace` PostgreSQL KV namespace. `write` and `read` round-trip metadata, while `validate` reports field paths for malformed application entries.

The authed, unauthed, reloadable, URL, module and server-version views are derived from the current metadata rather than fixed responses. Commands and resolvable commands use the captured workspace command registry, and `commands/ids` filters that registry by the requested command identifiers.
