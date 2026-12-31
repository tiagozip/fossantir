# opus search around search

The legacy and v2 search operations in `/foundry-search/api/opus` query saved search-around definitions. Each returns its own indexed result wrapper (`indexedSearchAround` or `indexedSearchAroundV2`), total hits, and a continuation token. The `startingTypeMatchesAnyClause` filter matches the starting object types in the definition; the local legacy fallback uses the first step's object type. Search tests create definitions through the matching `/opus-server/api/search-around` or `/opus-server/api/search-around/v2` route and check that unrelated types yield no results.

The definition store is persisted in Postgres through `kv`. The local write/read routes support creation and single fetch for these searches; version history, bulk retrieval, editing and duplication are outside this implementation. Execution of a search around is separate from searching for its saved definition.
