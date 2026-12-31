# Saved search arounds v2

`SearchAroundV2Service` uses the same PostgreSQL store as v1. `POST /ai-fde/api/search-around/v2/{searchAroundRid}/duplicate` creates a new Compass resource whose revision starts at 1. `POST /ai-fde/api/search-around/v2/searchArounds` returns existing requested definitions in a RID-keyed map with the `searchAroundV2` union envelope. `server/test/search-around.test.ts` verifies both routes, including copy independence and omission of unknown RIDs.
