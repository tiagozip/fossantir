# SubmissionCommentsService

`/foundry-ml/api/objective/{objectiveRid}/submission/{submissionRid}` serves `POST /comment` and GET `comments`, `comments-v2`, and `comments/count`. The client bundle establishes `pageOffset` for the former and `nextPageToken` for v2; no captured response is available.

Comments reuse the shared PostgreSQL-backed comments store, keyed by objective and submission, and require an existing objective and submission. The two listing variants page the same comments, and count returns their number. A comment can carry a thread ID for replies; page offsets must be non-negative integers. `server/test/submission-comments.test.ts` covers writes, reply metadata, isolation, offset pagination and persistence. Tracing shows PostgreSQL writes and shared comments memory reads.
