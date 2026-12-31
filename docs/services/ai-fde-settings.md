# AiFdeSettingsService

`GET` and `POST /ai-fde/api/settings` use the PostgreSQL-backed AI FDE store in `server/lib/ai-fde-store.ts`. GET returns the current user's attribution, skill enablement, model selection and bulk tool approval sections. POST applies the client's `unchanged` and `modification` unions, merging skill and model settings rather than replacing unrelated sections.

`server/test/ai-fde.test.ts` writes settings, reads them back, and confirms another user does not see them. Both exact endpoint paths return 200 with shared-memory reads or PostgreSQL writes in the operation tracer. The response is inferred from client readers because there is no captured tenant response.
