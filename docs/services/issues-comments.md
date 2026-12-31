# Issues comments

`POST /issues/api/comments/comments/page` reads the same per-issue thread as `/page-v2` and the generic comments service. Supply `issueRid`, optional `sortOrder`, `pageSize` and an offset `nextPageToken`. The response includes the page, total comment count, references for that page and a continuation token (null on the final page).

`server/test/issues-comments-page.test.ts` pages a two-comment issue in reverse order, deletes a comment through `/comments/api`, then checks that the legacy issues page no longer returns it.
