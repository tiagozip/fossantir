# InsightLayoutService

`/hubble-server/api/insight/layout/*` stores saved Insight layouts in the postgres kv store (`hubble` / `layouts`), written under an advisory lock.

- `create` and `update` take `shouldSetAsUserDefault` and `shouldSetAsGlobalDefault`. A user default is recorded per caller, and setting it clears the same caller's default on other layouts with the same scope. A global default is exclusive within a scope.
- scope is the sorted pair of `layout.objectTypeRids` and `layout.interfaceTypeRids`.
- `load-defaults` takes `{objectTypeRids, interfaceTypeRids}` and returns `userDefaultRid`, `globalDefaultRid` and `layoutToUse` (the caller's default, else the global one, else null). Layout views carry `insightLayoutRid`, `isUserDefault` and `isGlobalDefault`.
