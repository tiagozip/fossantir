# allow-deny-proxy-v2

`allowDenyProxyV2Api` is `/allow-deny-proxy-v2/api` in `docs/reference/endpoints.json`. No client chunk calls it, so the routes below are our own and not a pltcorp contract. `server/services/allow-deny-proxy-v2.ts` keeps an ordered allow and deny list that other services can consult.

- `GET /rules` lists rules in insertion order.
- `PUT /rules` creates one from `{ pattern, action, description? }`. `action` is `allow` or `deny`, `pattern` is a case insensitive glob where `*` matches any run of characters.
- `DELETE /rules/{id}` removes a rule, 404 `AllowDenyProxy:RuleNotFound` when it does not exist.
- `POST /check` takes `{ value }` and returns `{ value, decision, ruleId }`. The first matching rule wins and a value with no match is allowed.

Rules persist in the kv store under `allow-deny-proxy-v2/rules`. Nothing enforces them yet.
