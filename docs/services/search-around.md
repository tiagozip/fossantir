# Saved search arounds

The SearchAroundService and SearchAroundV2Service routes under `/ai-fde/api/search-around` persist saved definitions in the PostgreSQL KV store and register Compass resources. Creation accepts `name`, `parentFolderRid`, and `searchAround`, and returns the new RID. Bulk reads accept `searchAroundRids` and return a RID-keyed `searchArounds` map. Updates replace the definition; duplication copies it into the requested folder. V2 reads return the `searchAroundV2` union and retain previous versions.

The client bundle also binds these services to `opusServerApi`. This implementation currently covers the requested `aiFdeApi` routes; the equivalent `/opus-server/api` routes remain to be wired. Search-around execution is provided separately by the advanced search-around service. Concurrent updates are not yet serialized across processes.

Verification: `server/test/search-around.test.ts` exercises v1 creation, independent copies, and selective bulk reads on the public paths. Each successful request accesses PostgreSQL.
