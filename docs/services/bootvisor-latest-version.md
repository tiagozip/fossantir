# Bootvisor latest version

`GET /bootvisor/latest-version` on Magritte Coordinator and the ai-fde compatibility base returns `{ version }` from the deployment's `bootvisor/latest-version` PostgreSQL setting. It initializes the setting from `FOSSANTIR_BOOTVISOR_VERSION`, falling back to the client’s minimum supported version. It does not query a remote release server.
