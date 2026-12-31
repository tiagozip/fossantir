# email domain service

prefix `/email-service/api/domain`, endpoint key `emailServiceApi`.

The control panel custom sender domain UI calls `EmailDomainService` under the email service endpoint. The implementation stores one custom sender domain per enrollment in PostgreSQL KV. Like SMTP configuration, mutations require an administrator.

- `PUT /domain/by-enrollment/{enrollmentRid}` validates and normalizes `body.domain`, stores it for the enrollment, and returns `{domain}` with `status: "PENDING_VERIFICATION"` and an empty `dnsRecords` list.
- `GET /domain/by-enrollment/{enrollmentRid}` returns `{domain}` where `domain` is the stored record or `null`.
- `DELETE /domain/by-enrollment/{enrollmentRid}` removes only that enrollment's record and returns 204.
- `POST /domain/by-enrollments` accepts either an array of enrollment rids or `{enrollmentRids}` and returns an object keyed by rid with each stored domain record or `null`. A single PostgreSQL query fetches only the requested enrollments.

No captured response body exists for this service; the shape is inferred from the bundle code that reads `.domain.status` and `.domain.dnsRecords`. `server/test/email-domain.test.ts` exercises all four operations through the router with two isolated enrollments, PostgreSQL read-back, bulk lookup including a missing enrollment, and persisted removal. Operation tracing records PostgreSQL work and a successful status for each path.
