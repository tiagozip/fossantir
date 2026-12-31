# client addresses

The client builds each service client from a class and a service discovery key such as `eddieApi`. The key becomes an address through the endpoint map in the page shell. Many handlers were written before the key was known, so they answered only at `/ai-fde/api`.

`scripts/operations/clients.ts` reads the key from the code that builds the client. It follows these forms:

- `fetchClient(Class, key)` and `fetchClientOrUndefined(Class, key)`
- helpers that take the class and the key, and helpers that take only the class and pick the key themselves
- `new Class(bridge)`, where the bridge is written in place or comes from a factory in another module
- an arrow that receives the bridge next to its key, such as `make(e => new Class(e), Keys.REPORT)`
- wrapper classes that hold a `delegate`, and subclasses
- keys held in constants, enums, object getters, template strings and fallbacks such as `a || b`

An operation keeps no address when module versions disagree about the class, when the key is a function parameter, or when nothing in the bundles builds the class. When the key is known but no page shell gives it an address, `extract.ts` writes it to `discoveryKeys`.

Known addresses come from `docs/reference/endpoints.json` and the captured shells in `server/shells`. The shells add `gaia`, `gfisApi`, `cosmos`, `maverick`, `polis`, `cerberus`, `chat`, `chat-bridge`, `transformsAgentsServiceApi` and `shrinkwrapServiceApi`.

## answering at both addresses

`server/lib/client-addresses.json` lists the operations whose handler lives under `/ai-fde/api`, grouped by the address the client calls. The router first asks the services that own the address. If none of them answers, it passes the request to the `/ai-fde/api` handler. The access check runs for both paths, and `/control-panel/api` stays limited to admins.

To refresh the table, run `extract.ts` and then `bun scripts/operations/client-addresses.ts` before `build.ts`. The script reads the current `operations.json` to find what answers at `/ai-fde/api`, and it only adds entries.

Search arounds were stored separately at `/opus-server/api` and `/ai-fde/api`. Both now read the same items.
