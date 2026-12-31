# symbols-management-app

app route: `/workspace/symbols-management-app`

the app is a frontend for `map-rendering-service`. it displays available map symbols. 

### graphql
it uses two specific GraphQL queries via `graphql-gateway`:
- `AllSymbolTypesQuery`
- `RecentSymbolTypesQuery`

these are configured in `server/data/symbols-management-queries.json` and handled by the `graphql-gateway` service. without them, the app enters an infinite 429 retry loop.

### map-rendering-service
the app requests generic symbol types and renders them. `map-rendering-service` endpoints like `/symbols/objects/icons` are stubbed to return empty lists so the app can render successfully.
