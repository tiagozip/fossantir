# Issue search v2

`IssueSearchServiceV2.searchV2` uses `POST /issues/api/search/issues/v2/search-v2`, the same shared issue search engine as `/search`. The bundle exposes the service binding to `issuesApi`; no captured body exists. Supported filters include target RIDs, status inclusion/exclusion, text, archived state and labels. Sort, `from` and `count` select the page; aggregation filters count matching issues before pagination.

`server/test/issue-search-v2.test.ts` creates issues through router dispatch, checks resource isolation, severity sorting, offset pagination and aggregation counts, then closes an issue and verifies the search reflects that mutation. This exact path is no longer covered only indirectly by tests of its sibling `/search` operation.
