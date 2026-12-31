# table metadata

The TableMetadataService operations are under `/monocle/api/table`.

- `POST /repo` accepts `{repoRid, branch}` and returns `{rids}` by checking the repository's committed Python transform sources against dataset rid and Compass path outputs. It uses the code repository store and the same `repoSourcesFor` matcher as the code build runner.
- `POST /resources` accepts `{rids}` or `{folderRid}` and returns `{rids}` of descendant datasets by traversing the Compass resource tree.
- `POST /code-status` accepts `{rids, branch, fallbackBranches?}` and returns `{status: {datasetRid: UP_TO_DATE | UNAVAILABLE}}`, based on whether committed code on the first available requested branch targets each dataset. It does not silently use the repository's default branch when the requested branches are missing. It cannot yet distinguish running/failed CI builds from up-to-date transforms.
- `POST /stats` takes an array of `{datasetRid, branch, endTransactionRid?}` and returns `{statsV1: [], statsV2: [{...view, computedDatasetStats}]}` computed from committed dataset files and column data.

Tests create a repository and output dataset, check the repo/folder/code relationship and compare stats against a seeded dataset with actual rows.
