# Stream proxy

Branch, view and transactional JSON writes append to the shared persistent stream log. Partition `recordsV2`, transactional partition metadata and end offsets read that log; transactional writes also register queue transaction metadata. `server/test/stream-proxy-operations.test.ts` verifies writes, offset reads and reload. Transactional writes are visible immediately; there is no commit isolation. See [the proxy data note](../data/foundry-stream-proxy.md) for the inferred wire shapes.
