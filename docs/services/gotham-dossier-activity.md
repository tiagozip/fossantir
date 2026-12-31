# Gotham Dossier activity

Dossier review comments are persisted independently of the document body.

## Routes

- `GET /gotham/api/v1/dossiers/{id}/activity` returns ordered threads, replies and immutable audit events and advances the current user's read timestamp.
- `POST /gotham/api/v1/dossiers/{id}/activity` creates a thread from `{ body }`.
- `POST /gotham/api/v1/dossiers/{id}/activity/{threadId}/replies` appends a reply from `{ body }`.
- `PUT /gotham/api/v1/dossiers/{id}/activity/{threadId}/resolve` resolves or reopens from `{ resolved }`.

The server derives authors and actors from the authenticated user. Clients cannot submit author IDs or timestamps. Each comment, reply, resolve and reopen writes an audit event in the same transaction as the state change. Dossier read/write authorization is enforced for all operations.

The editor Activity rail follows the official Secure Collaboration `dossier-lap-large.png`: a measured 252 px dark panel with cards, author/timestamp rows, indented replies, resolved state and a New divider based on the user's prior read timestamp. Review activity is not exposed on anonymous public dossier snapshots. The public still establishes those resting controls but not exact submit animations or keyboard sequences.
