# smtp

`SmtpService` is called through `emailServiceApi`, so the routes sit under `/email-service/api/smtp/...`. `server/services/smtp.ts` owns them and the rest of `/email-service/api` stays with `email-service.ts`.

- `GET /smtp/configuration/{enrollmentRid}`: the saved `{host, port, protocol, defaultSenderAddress}`, or 204 when none is set.
- `POST /smtp/configuration/{enrollmentRid}`: validates host, a port in 1..65535 and the client protocols `SMTPS` or `SMTP_TLS`, saves it and answers 204. an invalid replacement returns 400 and leaves the last valid configuration intact.
- `DELETE /smtp/configuration/{enrollmentRid}`: drops the configuration, domains, status and the stored credentials.
- `POST /smtp/configuration/{enrollmentRid}/credentials`: `{username, password}` goes into the encrypted credential store (scope `smtp`) and never into the kv blob.
- `POST` and `DELETE /smtp/configuration/{enrollmentRid}/domain`: a bare json string, lowercased and de-duplicated. `GET .../domains` lists them as `[{domain, valid: false}]`; DNS verification is not implemented.
- `GET` and `POST /smtp/status/{enrollmentRid}`: a boolean enabled flag, false by default.

These routes require an administrator. state lives in the kv namespace `smtp`. `smtpCredential(rid)` reads the credentials back for a future sender. fossantir still sends mail only through `FOSSANTIR_SMTP_URL`. All nine operations are exercised through the shared dispatcher, with encrypted credential checks, domain normalization and enrollment isolation. The extractor pins `SmtpService` to `emailServiceApi` instead of inheriting unrelated endpoint candidates. Successful reads trace to the enrollment map; writes trace to PostgreSQL. Deletion clears the persisted enrollment and evicts its cached credentials.
